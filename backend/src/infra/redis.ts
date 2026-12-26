import Redis from 'ioredis';
import { getEnv } from '../config/env';
import { logger } from './logger';

export const REDIS_KEYS = {
  ridersGeo: 'riders:geo',
  riderState: (riderId: string) => `rider:state:${riderId}`,
  riderActiveOrder: (riderId: string) => `rider:active_order:${riderId}`,
  riderActiveOrders: (riderId: string) => `rider:active_orders:${riderId}`,
  riderLocationBuffer: 'rider:location:buffer',
  riderLocationConsumerGroup: 'rider-history-writers',
  trackingChannel: (orderId: string) => `tracking:order:${orderId}`,
  trackingEventSeq: 'tracking:event_seq',
} as const;

let redisClient: Redis | null = null;

export function getRedis(): Redis {
  if (!redisClient) {
    const env = getEnv();
    redisClient = new Redis(env.REDIS_URL, {
      maxRetriesPerRequest: null,
      enableReadyCheck: true,
    });

    redisClient.on('error', (err) => {
      logger.error({ err }, 'Redis client error');
    });

    redisClient.on('connect', () => {
      logger.debug('Redis client connected');
    });
  }

  return redisClient;
}

/**
 * Creates a dedicated Redis connection (required for BullMQ workers and Pub/Sub subscribers).
 */
export function createRedisConnection(): Redis {
  const env = getEnv();
  const conn = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
  });

  conn.on('error', (err) => {
    logger.error({ err }, 'Dedicated Redis connection error');
  });

  return conn;
}

export async function checkRedisConnection(): Promise<boolean> {
  const redis = getRedis();
  const pong = await redis.ping();
  return pong === 'PONG';
}

export interface NearbyRiderCandidate {
  riderId: string;
  distanceKm: number;
  lat: number;
  lng: number;
}

export interface RiderLocationIngestionParams {
  riderId: string;
  lat: number;
  lng: number;
  timestampMs: number;
  ttlSeconds: number;
  heading?: number;
  speed?: number;
}

/**
 * Lua script ensuring atomic, monotonic latest-location updates:
 * - Only updates riders:geo and rider:state:<id> if no newer timestamp exists (incomingTs >= currentTs).
 * - Always appends the history sample to the Redis Stream (no MAXLEN trimming).
 * Returns { streamEntryId, appliedLatest (1 or 0) }.
 */
const RECORD_RIDER_LOCATION_LUA = `
local geoKey = KEYS[1]
local stateKey = KEYS[2]
local streamKey = KEYS[3]

local riderId = ARGV[1]
local lat = ARGV[2]
local lng = ARGV[3]
local incomingTs = tonumber(ARGV[4])
local ttlSeconds = tonumber(ARGV[5])
local hasHeading = ARGV[6]
local heading = ARGV[7]
local hasSpeed = ARGV[8]
local speed = ARGV[9]

local currentTsRaw = redis.call('HGET', stateKey, 'ts')
local currentTs = currentTsRaw and tonumber(currentTsRaw) or nil
local appliedLatest = 0

if (not currentTs) or (incomingTs >= currentTs) then
  redis.call('GEOADD', geoKey, lng, lat, riderId)
  redis.call('HSET', stateKey, 'lat', lat, 'lng', lng, 'ts', tostring(incomingTs))
  if hasHeading == '1' then
    redis.call('HSET', stateKey, 'heading', heading)
  end
  if hasSpeed == '1' then
    redis.call('HSET', stateKey, 'speed', speed)
  end
  redis.call('EXPIRE', stateKey, ttlSeconds)
  appliedLatest = 1
end

local streamId = redis.call(
  'XADD', streamKey, '*',
  'riderId', riderId,
  'lat', lat,
  'lng', lng,
  'ts', tostring(incomingTs)
)

return { streamId, appliedLatest }
`;

/**
 * Atomically updates latest rider location in Redis GEO, refreshes the TTL-based
 * state hash (only if timestamp is >= stored ts), and appends the history sample
 * to the untrimmed Redis Stream.
 */
export async function recordRiderLocationInRedis(
  params: RiderLocationIngestionParams
): Promise<{ streamEntryId: string; appliedLatest: boolean }> {
  const { riderId, lat, lng, timestampMs, ttlSeconds, heading, speed } = params;
  const redis = getRedis();

  const result = (await redis.eval(
    RECORD_RIDER_LOCATION_LUA,
    3,
    REDIS_KEYS.ridersGeo,
    REDIS_KEYS.riderState(riderId),
    REDIS_KEYS.riderLocationBuffer,
    riderId,
    String(lat),
    String(lng),
    String(timestampMs),
    String(ttlSeconds),
    heading !== undefined ? '1' : '0',
    heading !== undefined ? String(heading) : '',
    speed !== undefined ? '1' : '0',
    speed !== undefined ? String(speed) : ''
  )) as [string, number];

  return {
    streamEntryId: typeof result?.[0] === 'string' ? result[0] : '',
    appliedLatest: result?.[1] === 1,
  };
}

export interface RiderRedisState {
  lat: number;
  lng: number;
  ts: number;
  heading?: number;
  speed?: number;
}

/**
 * Reads rider state from Redis and validates BOTH key presence (TTL) and explicit timestamp freshness.
 * Returns null if the state key is missing, expired, or older than ttlSeconds.
 */
export async function getFreshRiderState(
  riderId: string,
  ttlSeconds: number,
  nowMs = Date.now()
): Promise<RiderRedisState | null> {
  const redis = getRedis();
  const data = await redis.hgetall(REDIS_KEYS.riderState(riderId));
  if (!data || !data.ts || !data.lat || !data.lng) {
    return null;
  }

  const ts = Number(data.ts);
  if (!Number.isFinite(ts) || nowMs - ts > ttlSeconds * 1000) {
    return null;
  }

  return {
    lat: Number(data.lat),
    lng: Number(data.lng),
    ts,
    ...(data.heading !== undefined ? { heading: Number(data.heading) } : {}),
    ...(data.speed !== undefined ? { speed: Number(data.speed) } : {}),
  };
}

/**
 * Queries Redis GEO for nearby riders and explicitly filters out stale GEO members
 * using BOTH Redis TTL key presence and explicit timestamp freshness validation.
 * Stale members are pruned lazily via ZREM.
 */
export async function findFreshNearbyRiders(
  lat: number,
  lng: number,
  radiusKm: number,
  limit = 50,
  ttlSeconds?: number
): Promise<NearbyRiderCandidate[]> {
  const env = getEnv();
  const maxAgeMs = (ttlSeconds ?? env.RIDER_LOCATION_TTL_SECONDS) * 1000;
  const nowMs = Date.now();
  const redis = getRedis();

  const raw = (await redis.call(
    'GEOSEARCH',
    REDIS_KEYS.ridersGeo,
    'FROMLONLAT',
    String(lng),
    String(lat),
    'BYRADIUS',
    String(radiusKm),
    'km',
    'ASC',
    'COUNT',
    String(limit),
    'WITHDIST',
    'WITHCOORD'
  )) as Array<[string, string, [string, string]]>;

  if (!raw || raw.length === 0) {
    return [];
  }

  const pipeline = redis.pipeline();
  for (const entry of raw) {
    pipeline.hget(REDIS_KEYS.riderState(entry[0]), 'ts');
  }
  const freshnessResults = await pipeline.exec();

  const fresh: NearbyRiderCandidate[] = [];
  const staleIds: string[] = [];

  for (let i = 0; i < raw.length; i++) {
    const [riderId, distStr, [lonStr, latStr]] = raw[i];
    const tsVal = freshnessResults?.[i]?.[1];
    const ts = typeof tsVal === 'string' ? Number(tsVal) : NaN;
    const isFresh = Number.isFinite(ts) && nowMs - ts <= maxAgeMs;

    if (isFresh) {
      fresh.push({
        riderId,
        distanceKm: Number(distStr),
        lng: Number(lonStr),
        lat: Number(latStr),
      });
    } else {
      staleIds.push(riderId);
    }
  }

  if (staleIds.length > 0) {
    await redis.zrem(REDIS_KEYS.ridersGeo, ...staleIds);
    logger.debug({ prunedCount: staleIds.length }, 'Pruned stale riders from Redis GEO');
  }

  return fresh;
}

export async function disconnectRedis(): Promise<void> {
  if (redisClient) {
    await redisClient.quit();
    redisClient = null;
  }
}
