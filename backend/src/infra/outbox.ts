import { OutboxStatus } from '@prisma/client';
import { getPrisma } from './db';
import { publishTrackingEvent } from './events';
import { logger } from './logger';
import { getDispatchQueue, getOfferExpiryQueue } from './queues';
import { getRedis, REDIS_KEYS } from './redis';

export const OUTBOX_EVENT_TYPES = {
  ORDER_READY: 'ORDER_READY',
  DISPATCH_RETRY: 'DISPATCH_RETRY',
  OFFER_EXPIRY_SCHEDULE: 'OFFER_EXPIRY_SCHEDULE',
  TRACKING_ORDER_ACTIVATED: 'TRACKING_ORDER_ACTIVATED',
  TRACKING_ORDER_DEACTIVATED: 'TRACKING_ORDER_DEACTIVATED',
  TRACKING_STATUS_CHANGED: 'TRACKING_STATUS_CHANGED',
} as const;

const MAX_OUTBOX_ATTEMPTS = 10;

interface OrderDispatchOutboxPayload {
  orderId: string;
  attempt: number;
  expectedSearchRetry?: number;
  delayMs?: number;
}

interface OfferExpiryOutboxPayload {
  offerId: string;
  orderId: string;
  riderId: string;
  delayMs: number;
}

interface TrackingMembershipOutboxPayload {
  orderId: string;
  riderId?: string;
  status: string;
  dispatchStatus: string;
}

interface ClaimedOutboxRow {
  id: string;
  event_type: string;
  aggregate_id: string;
  payload: OrderDispatchOutboxPayload | OfferExpiryOutboxPayload | TrackingMembershipOutboxPayload;
  attempts: number;
}

export interface OutboxFlushResult {
  claimed: number;
  processed: number;
  retried: number;
  failed: number;
}

/**
 * Transactional Outbox relay:
 * 1. Atomically claims PENDING outbox events using FOR UPDATE SKIP LOCKED.
 * 2. Enqueues the corresponding BullMQ job with deterministic jobId.
 * 3. Marks the outbox row PROCESSED only after enqueueing succeeds.
 *    On failure, returns it to PENDING (or FAILED after MAX_OUTBOX_ATTEMPTS).
 */
export async function flushPendingOutboxEvents(limit = 50): Promise<OutboxFlushResult> {
  const prisma = getPrisma();
  const result: OutboxFlushResult = {
    claimed: 0,
    processed: 0,
    retried: 0,
    failed: 0,
  };

  const claimed = await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<ClaimedOutboxRow[]>`
      SELECT id, event_type, aggregate_id, payload, attempts
      FROM outbox_events
      WHERE status = 'PENDING'
      ORDER BY created_at ASC
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    `;

    if (rows.length === 0) {
      return [];
    }

    const ids = rows.map((r) => r.id);
    await tx.$executeRaw`
      UPDATE outbox_events
      SET status = 'PROCESSING', attempts = attempts + 1
      WHERE id = ANY(${ids}::uuid[])
    `;

    return rows.map((r) => ({ ...r, attempts: r.attempts + 1 }));
  });

  result.claimed = claimed.length;

  for (const event of claimed) {
    try {
      if (
        event.event_type === OUTBOX_EVENT_TYPES.ORDER_READY ||
        event.event_type === OUTBOX_EVENT_TYPES.DISPATCH_RETRY
      ) {
        const payload = event.payload as OrderDispatchOutboxPayload;
        const expectedSearchRetry = payload.expectedSearchRetry ?? 0;
        const jobId = `dispatch-${payload.orderId}-a${payload.attempt}-s${expectedSearchRetry}`;

        await getDispatchQueue().add(
          'dispatch-order',
          {
            orderId: payload.orderId,
            attempt: payload.attempt,
            expectedSearchRetry,
          },
          {
            jobId,
            ...(payload.delayMs && payload.delayMs > 0 ? { delay: payload.delayMs } : {}),
          }
        );
      } else if (event.event_type === OUTBOX_EVENT_TYPES.OFFER_EXPIRY_SCHEDULE) {
        const payload = event.payload as OfferExpiryOutboxPayload;
        await getOfferExpiryQueue().add(
          'offer-expiry',
          {
            offerId: payload.offerId,
            orderId: payload.orderId,
            riderId: payload.riderId,
          },
          {
            jobId: `expiry-${payload.offerId}`,
            delay: Math.max(0, payload.delayMs),
          }
        );
      } else if (event.event_type === OUTBOX_EVENT_TYPES.TRACKING_ORDER_ACTIVATED) {
        const payload = event.payload as TrackingMembershipOutboxPayload;
        if (payload.riderId) {
          await getRedis().sadd(REDIS_KEYS.riderActiveOrders(payload.riderId), payload.orderId);
        }
        await publishTrackingEvent({
          type: 'status',
          orderId: payload.orderId,
          timestamp: new Date().toISOString(),
          data: {
            status: payload.status,
            dispatchStatus: payload.dispatchStatus,
            ...(payload.riderId ? { assignedRiderId: payload.riderId } : {}),
          },
        });
      } else if (event.event_type === OUTBOX_EVENT_TYPES.TRACKING_ORDER_DEACTIVATED) {
        const payload = event.payload as TrackingMembershipOutboxPayload;
        if (payload.riderId) {
          await getRedis().srem(REDIS_KEYS.riderActiveOrders(payload.riderId), payload.orderId);
        }
        await publishTrackingEvent({
          type: 'status',
          orderId: payload.orderId,
          timestamp: new Date().toISOString(),
          data: {
            status: payload.status,
            dispatchStatus: payload.dispatchStatus,
          },
        });
      } else if (event.event_type === OUTBOX_EVENT_TYPES.TRACKING_STATUS_CHANGED) {
        const payload = event.payload as TrackingMembershipOutboxPayload;
        await publishTrackingEvent({
          type: 'status',
          orderId: payload.orderId,
          timestamp: new Date().toISOString(),
          data: {
            status: payload.status,
            dispatchStatus: payload.dispatchStatus,
          },
        });
      } else {
        logger.warn({ eventId: event.id, eventType: event.event_type }, 'Unknown outbox event type');
      }

      await prisma.outboxEvent.update({
        where: { id: event.id },
        data: {
          status: OutboxStatus.PROCESSED,
          processedAt: new Date(),
          lastError: null,
        },
      });
      result.processed += 1;
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      const exhausted = event.attempts >= MAX_OUTBOX_ATTEMPTS;

      await prisma.outboxEvent.update({
        where: { id: event.id },
        data: {
          status: exhausted ? OutboxStatus.FAILED : OutboxStatus.PENDING,
          lastError: errorMessage,
        },
      });

      if (exhausted) {
        result.failed += 1;
        logger.error({ err, eventId: event.id }, 'Outbox event exhausted max attempts');
      } else {
        result.retried += 1;
        logger.warn(
          { err, eventId: event.id, attempt: event.attempts },
          'Outbox enqueue failed; scheduled retry'
        );
      }
    }
  }

  return result;
}
