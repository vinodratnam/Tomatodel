import os from 'os';
import { getEnv } from '../../config/env';
import { getPrisma } from '../../infra/db';
import { logger } from '../../infra/logger';
import {
  getFreshRiderState,
  getRedis,
  recordRiderLocationInRedis,
  REDIS_KEYS,
} from '../../infra/redis';
import { publishLocationUpdatesForRider } from '../tracking/tracking.service';
import { UpdateRiderLocationInput } from './riders.schema';
import {
  LocationHistoryFlushStats,
  RiderAvailabilityResponse,
  RiderLocationResponse,
} from './riders.types';

const CONSUMER_NAME_PREFIX = 'worker';

interface ParsedStreamEntry {
  streamId: string;
  riderId: string;
  lat: number;
  lng: number;
  recordedAt: Date;
}

function parseStreamEntry(streamId: string, rawFields: string[]): ParsedStreamEntry | null {
  const fields: Record<string, string> = {};
  for (let i = 0; i < rawFields.length; i += 2) {
    fields[rawFields[i]] = rawFields[i + 1];
  }

  const riderId = fields.riderId;
  const lat = Number(fields.lat);
  const lng = Number(fields.lng);
  const ts = Number(fields.ts);

  if (!riderId || !Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(ts)) {
    return null;
  }

  return {
    streamId,
    riderId,
    lat,
    lng,
    recordedAt: new Date(ts),
  };
}

/**
 * Ensures the Redis Streams consumer group exists (idempotent; ignores BUSYGROUP).
 */
export async function ensureLocationConsumerGroup(): Promise<void> {
  const redis = getRedis();
  try {
    await redis.call(
      'XGROUP',
      'CREATE',
      REDIS_KEYS.riderLocationBuffer,
      REDIS_KEYS.riderLocationConsumerGroup,
      '0',
      'MKSTREAM'
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : '';
    if (!message.includes('BUSYGROUP')) {
      throw err;
    }
  }
}

export async function updateRiderLocation(
  riderId: string,
  input: UpdateRiderLocationInput
): Promise<RiderLocationResponse> {
  const env = getEnv();
  const timestampMs = Date.now();

  await recordRiderLocationInRedis({
    riderId,
    lat: input.lat,
    lng: input.lng,
    timestampMs,
    ttlSeconds: env.RIDER_LOCATION_TTL_SECONDS,
    ...(input.heading !== undefined ? { heading: input.heading } : {}),
    ...(input.speed !== undefined ? { speed: input.speed } : {}),
  });

  const recordedAt = new Date(timestampMs).toISOString();

  // Transient location updates are published directly via Redis Pub/Sub (never block ingestion).
  try {
    await publishLocationUpdatesForRider(riderId, {
      lat: input.lat,
      lng: input.lng,
      heading: input.heading,
      speed: input.speed,
      recordedAt,
    });
  } catch (err) {
    logger.warn({ err, riderId }, 'Failed to publish transient rider location event');
  }

  return {
    riderId,
    lat: input.lat,
    lng: input.lng,
    ...(input.heading !== undefined ? { heading: input.heading } : {}),
    ...(input.speed !== undefined ? { speed: input.speed } : {}),
    recordedAt,
    online: true,
  };
}

export async function getRiderAvailability(riderId: string): Promise<RiderAvailabilityResponse> {
  const env = getEnv();
  const state = await getFreshRiderState(riderId, env.RIDER_LOCATION_TTL_SECONDS);

  if (!state) {
    return { riderId, online: false };
  }

  return {
    riderId,
    online: true,
    lat: state.lat,
    lng: state.lng,
    lastSeenAt: new Date(state.ts).toISOString(),
  };
}

async function getStreamBacklogMetrics(): Promise<{ streamLength: number; pendingCount: number }> {
  const redis = getRedis();
  const streamLength = (await redis.call('XLEN', REDIS_KEYS.riderLocationBuffer)) as number;
  const pendingSummary = (await redis.call(
    'XPENDING',
    REDIS_KEYS.riderLocationBuffer,
    REDIS_KEYS.riderLocationConsumerGroup
  )) as [number, ...unknown[]];
  const pendingCount = Number(pendingSummary?.[0] ?? 0);
  return { streamLength, pendingCount };
}

/**
 * Drains buffered rider location pings from the Redis Stream into PostgreSQL in batches.
 *
 * Guarantees:
 * - No automatic MAXLEN trimming: unacknowledged entries are never silently discarded.
 * - Uses XAUTOCLAIM to recover abandoned pending entries from crashed workers.
 * - Inserts into PostgreSQL with `sample_id = streamId` and `skipDuplicates: true`.
 * - Calls XACK + XDEL ONLY AFTER PostgreSQL commit succeeds.
 */
export async function flushRiderLocationHistoryBatch(options?: {
  batchSize?: number;
  consumerName?: string;
  minIdleMs?: number;
  simulateCrashBeforeAck?: boolean;
}): Promise<LocationHistoryFlushStats> {
  const env = getEnv();
  const redis = getRedis();
  const prisma = getPrisma();

  const batchSize = options?.batchSize ?? env.RIDER_HISTORY_BATCH_SIZE;
  const consumerName =
    options?.consumerName ?? `${CONSUMER_NAME_PREFIX}-${os.hostname()}-${process.pid}`;
  const minIdleMs = options?.minIdleMs ?? 30_000;

  await ensureLocationConsumerGroup();

  const entries: ParsedStreamEntry[] = [];
  const invalidIds: string[] = [];

  // 1. Reclaim abandoned pending entries (crash recovery).
  const autoClaimResult = (await redis.call(
    'XAUTOCLAIM',
    REDIS_KEYS.riderLocationBuffer,
    REDIS_KEYS.riderLocationConsumerGroup,
    consumerName,
    String(minIdleMs),
    '0-0',
    'COUNT',
    String(batchSize)
  )) as [string, Array<[string, string[]]>];

  const reclaimed = autoClaimResult?.[1] ?? [];
  for (const [streamId, rawFields] of reclaimed) {
    if (!rawFields) continue;
    const parsed = parseStreamEntry(streamId, rawFields);
    if (parsed) {
      entries.push(parsed);
    } else {
      invalidIds.push(streamId);
    }
  }

  // 2. Read new entries if batch has remaining capacity.
  const remaining = batchSize - entries.length;
  if (remaining > 0) {
    const readResult = (await redis.call(
      'XREADGROUP',
      'GROUP',
      REDIS_KEYS.riderLocationConsumerGroup,
      consumerName,
      'COUNT',
      String(remaining),
      'STREAMS',
      REDIS_KEYS.riderLocationBuffer,
      '>'
    )) as Array<[string, Array<[string, string[]]>]> | null;

    const streamBatch = readResult?.[0]?.[1] ?? [];
    for (const [streamId, rawFields] of streamBatch) {
      if (!rawFields) continue;
      const parsed = parseStreamEntry(streamId, rawFields);
      if (parsed) {
        entries.push(parsed);
      } else {
        invalidIds.push(streamId);
      }
    }
  }

  // Acknowledge malformed entries so they do not poison the stream indefinitely.
  if (invalidIds.length > 0) {
    await redis.call(
      'XACK',
      REDIS_KEYS.riderLocationBuffer,
      REDIS_KEYS.riderLocationConsumerGroup,
      ...invalidIds
    );
    await redis.call('XDEL', REDIS_KEYS.riderLocationBuffer, ...invalidIds);
    logger.warn({ count: invalidIds.length }, 'Discarded malformed rider location stream entries');
  }

  if (entries.length === 0) {
    const metrics = await getStreamBacklogMetrics();
    return {
      claimed: 0,
      inserted: 0,
      acknowledged: 0,
      ...metrics,
    };
  }

  // 3. Persist batch to PostgreSQL FIRST with unique sample_id deduplication.
  const insertResult = await prisma.riderLocationHistory.createMany({
    data: entries.map((e) => ({
      sampleId: e.streamId,
      riderId: e.riderId,
      lat: e.lat,
      lng: e.lng,
      recordedAt: e.recordedAt,
    })),
    skipDuplicates: true,
  });

  // Hook strictly for deterministic crash-recovery integration testing.
  if (options?.simulateCrashBeforeAck) {
    const metrics = await getStreamBacklogMetrics();
    return {
      claimed: entries.length,
      inserted: insertResult.count,
      acknowledged: 0,
      ...metrics,
    };
  }

  // 4. Acknowledge and delete ONLY AFTER PostgreSQL commit succeeds.
  const streamIds = entries.map((e) => e.streamId);
  await redis.call(
    'XACK',
    REDIS_KEYS.riderLocationBuffer,
    REDIS_KEYS.riderLocationConsumerGroup,
    ...streamIds
  );
  await redis.call('XDEL', REDIS_KEYS.riderLocationBuffer, ...streamIds);

  const metrics = await getStreamBacklogMetrics();
  if (metrics.pendingCount > batchSize || metrics.streamLength > batchSize * 10) {
    logger.warn(metrics, 'Rider location history stream backlog is growing');
  }

  return {
    claimed: entries.length,
    inserted: insertResult.count,
    acknowledged: streamIds.length,
    ...metrics,
  };
}
