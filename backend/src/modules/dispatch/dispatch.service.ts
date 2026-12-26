import { DispatchStatus, OfferStatus, OrderStatus, OutboxStatus, Prisma } from '@prisma/client';
import { getEnv } from '../../config/env';
import { getPrisma } from '../../infra/db';
import { AppError } from '../../infra/errors';
import { OUTBOX_EVENT_TYPES } from '../../infra/outbox';
import { findFreshNearbyRiders } from '../../infra/redis';
import { DispatchOrderJobData } from '../../infra/queues';
import {
  AcceptOfferResponse,
  DispatchOutcome,
  RejectOfferResponse,
  RiderOffersResponse,
} from './dispatch.types';

interface LockedOrderRow {
  id: string;
  restaurant_id: string;
  assigned_rider_id: string | null;
  status: OrderStatus;
  dispatch_status: DispatchStatus;
  dispatch_attempts: number;
  dispatch_search_retries: number;
}

interface LockedOfferRow {
  id: string;
  order_id: string;
  rider_id: string;
  status: OfferStatus;
  expires_at: Date;
}

function getUniqueViolationTarget(err: unknown): string {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== 'P2002') {
    return '';
  }
  const target = err.meta?.target;
  if (Array.isArray(target)) {
    return target.join(',');
  }
  return typeof target === 'string' ? target : '';
}

/**
 * Lists currently active (PENDING and unexpired per PostgreSQL clock_timestamp()) offers for a rider.
 * Exact contest response shape: { offers: [{ offer_id, order_id }] }.
 */
export async function getRiderOffers(riderId: string): Promise<RiderOffersResponse> {
  const prisma = getPrisma();
  const rows = await prisma.$queryRaw<Array<{ id: string; order_id: string }>>`
    SELECT id, order_id
    FROM dispatch_offers
    WHERE rider_id = ${riderId}::uuid
      AND status = 'PENDING'
      AND expires_at > clock_timestamp()
    ORDER BY created_at ASC
  `;

  return {
    offers: rows.map((row) => ({
      offer_id: row.id,
      order_id: row.order_id,
    })),
  };
}

/**
 * Core queue-driven dispatch logic.
 * - Uses Redis GEO for candidate discovery (ranking fresh <=60s riders by distance).
 * - Uses PostgreSQL transactions, canonical lock order (Order -> DispatchOffer -> OrderAssignment -> Rider),
 *   and clock_timestamp() for all correctness and expiry guarantees.
 * - Validates BOTH job.expectedSearchRetry === order.dispatch_search_retries AND
 *   job.attempt === order.dispatch_attempts + 1 inside the order lock.
 * - Never performs direct post-commit BullMQ enqueueing; schedules subsequent work via outbox_events.
 */
export async function dispatchOrder(
  job: DispatchOrderJobData,
  options?: { maxSearchRetries?: number }
): Promise<DispatchOutcome> {
  const env = getEnv();
  const prisma = getPrisma();
  const maxSearchRetries = options?.maxSearchRetries ?? env.DISPATCH_MAX_ATTEMPTS;

  // 1. Unlocked pre-check to fetch restaurant coordinates and previously offered riders.
  const orderInfo = await prisma.order.findUnique({
    where: { id: job.orderId },
    select: {
      id: true,
      status: true,
      assignedRiderId: true,
      dispatchAttempts: true,
      dispatchSearchRetries: true,
      restaurant: { select: { lat: true, lng: true } },
    },
  });

  if (!orderInfo) {
    return { outcome: 'noop', reason: 'order_not_found' };
  }
  if (orderInfo.status !== OrderStatus.READY || orderInfo.assignedRiderId !== null) {
    return { outcome: 'noop', reason: 'order_not_ready_or_assigned' };
  }
  if (
    job.expectedSearchRetry !== orderInfo.dispatchSearchRetries ||
    job.attempt !== orderInfo.dispatchAttempts + 1
  ) {
    return { outcome: 'noop', reason: 'stale_job_counters' };
  }

  // If max offer attempts already reached, finalize UNASSIGNED under order lock.
  if (orderInfo.dispatchAttempts >= env.DISPATCH_MAX_ATTEMPTS) {
    return await prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<LockedOrderRow[]>`
        SELECT id, restaurant_id, assigned_rider_id, status, dispatch_status, dispatch_attempts, dispatch_search_retries
        FROM orders
        WHERE id = ${job.orderId}::uuid
        FOR UPDATE
      `;
      if (locked.length === 0) return { outcome: 'noop', reason: 'order_not_found' };
      const ord = locked[0];
      if (ord.status !== OrderStatus.READY || ord.assigned_rider_id !== null) {
        return { outcome: 'noop', reason: 'order_not_ready_or_assigned' };
      }
      if (
        job.expectedSearchRetry !== ord.dispatch_search_retries ||
        job.attempt !== ord.dispatch_attempts + 1
      ) {
        return { outcome: 'noop', reason: 'stale_job_counters' };
      }
      if (ord.dispatch_attempts >= env.DISPATCH_MAX_ATTEMPTS) {
        await tx.order.update({
          where: { id: ord.id },
          data: { dispatchStatus: DispatchStatus.UNASSIGNED },
        });
        return { outcome: 'unassigned', reason: 'max_attempts' };
      }
      return { outcome: 'noop', reason: 'state_changed' };
    });
  }

  // Exclude riders already offered this order (backed by UNIQUE (order_id, rider_id)).
  const priorOffers = await prisma.dispatchOffer.findMany({
    where: { orderId: job.orderId },
    select: { riderId: true },
  });
  const excludedRiderIds = new Set(priorOffers.map((o) => o.riderId));

  // Discover fresh nearby riders via Redis GEO (ranked ascending by distance).
  const nearbyCandidates = await findFreshNearbyRiders(
    orderInfo.restaurant.lat,
    orderInfo.restaurant.lng,
    env.DISPATCH_SEARCH_RADIUS_KM,
    50,
    env.RIDER_LOCATION_TTL_SECONDS
  );
  const candidates = nearbyCandidates.filter((c) => !excludedRiderIds.has(c.riderId));

  // 2. Try each candidate in distance order using a short, deadlock-free TX per attempt.
  for (const candidate of candidates) {
    try {
      const txResult = await prisma.$transaction<DispatchOutcome | null>(async (tx) => {
        // Canonical lock order step 1: orders
        const lockedOrders = await tx.$queryRaw<LockedOrderRow[]>`
          SELECT id, restaurant_id, assigned_rider_id, status, dispatch_status, dispatch_attempts, dispatch_search_retries
          FROM orders
          WHERE id = ${job.orderId}::uuid
          FOR UPDATE
        `;
        if (lockedOrders.length === 0) {
          return { outcome: 'noop', reason: 'order_not_found' };
        }
        const ord = lockedOrders[0];

        if (ord.status !== OrderStatus.READY || ord.assigned_rider_id !== null) {
          return { outcome: 'noop', reason: 'order_not_ready_or_assigned' };
        }
        // Mandatory two-counter job validation under order row lock.
        if (
          job.expectedSearchRetry !== ord.dispatch_search_retries ||
          job.attempt !== ord.dispatch_attempts + 1
        ) {
          return { outcome: 'noop', reason: 'stale_job_counters' };
        }
        if (ord.dispatch_attempts >= env.DISPATCH_MAX_ATTEMPTS) {
          await tx.order.update({
            where: { id: ord.id },
            data: { dispatchStatus: DispatchStatus.UNASSIGNED },
          });
          return { outcome: 'unassigned', reason: 'max_attempts' };
        }

        // Canonical lock order step 2: check for existing PENDING dispatch_offer
        const pendingOffers = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM dispatch_offers
          WHERE order_id = ${ord.id}::uuid AND status = 'PENDING'
          FOR UPDATE
        `;
        if (pendingOffers.length > 0) {
          return { outcome: 'noop', reason: 'pending_offer_exists' };
        }

        // Canonical lock order step 3: check for active order_assignment
        const activeAssignments = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM order_assignments
          WHERE order_id = ${ord.id}::uuid AND active = true
          FOR UPDATE
        `;
        if (activeAssignments.length > 0) {
          return { outcome: 'noop', reason: 'active_assignment_exists' };
        }

        // Canonical lock order step 4: lock candidate rider
        const lockedRiders = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM riders WHERE id = ${candidate.riderId}::uuid FOR UPDATE
        `;
        if (lockedRiders.length === 0) {
          return null; // Try next candidate
        }

        // Atomic capacity reservation (respects is_active and reserved_count + active_assignments_count < capacity).
        const reserved = await tx.$executeRaw`
          UPDATE riders
          SET reserved_count = reserved_count + 1, updated_at = clock_timestamp()
          WHERE id = ${candidate.riderId}::uuid
            AND is_active = true
            AND (reserved_count + active_assignments_count) < capacity
        `;
        if (reserved !== 1) {
          return null; // Candidate full or inactive -> try next candidate
        }

        const nextAttempt = ord.dispatch_attempts + 1;
        const ttlSeconds = env.DISPATCH_OFFER_TTL_SECONDS;
        const insertedOffers = await tx.$queryRaw<Array<{ id: string }>>`
          INSERT INTO dispatch_offers (id, order_id, rider_id, attempt_number, status, expires_at, created_at)
          VALUES (
            gen_random_uuid(),
            ${ord.id}::uuid,
            ${candidate.riderId}::uuid,
            ${nextAttempt},
            'PENDING',
            clock_timestamp() + (${ttlSeconds} * interval '1 second'),
            clock_timestamp()
          )
          RETURNING id
        `;
        const offerId = insertedOffers[0].id;

        await tx.order.update({
          where: { id: ord.id },
          data: {
            dispatchStatus: DispatchStatus.OFFERED,
            dispatchAttempts: nextAttempt,
          },
        });

        // Transactional Outbox: schedule delayed offer-expiry job atomically.
        await tx.outboxEvent.create({
          data: {
            eventType: OUTBOX_EVENT_TYPES.OFFER_EXPIRY_SCHEDULE,
            aggregateId: offerId,
            payload: {
              offerId,
              orderId: ord.id,
              riderId: candidate.riderId,
              delayMs: ttlSeconds * 1000,
            },
            status: OutboxStatus.PENDING,
          },
        });

        return {
          outcome: 'offered',
          offerId,
          riderId: candidate.riderId,
          attempt: nextAttempt,
        };
      });

      if (txResult !== null) {
        return txResult;
      }
    } catch (err) {
      const target = getUniqueViolationTarget(err);
      if (target.includes('order_id') && target.includes('rider_id')) {
        // Rider was already offered this order concurrently -> skip to next candidate.
        continue;
      }
      if (target.includes('dispatch_offers_one_pending_per_order_idx')) {
        return { outcome: 'noop', reason: 'pending_offer_exists' };
      }
      throw err;
    }
  }

  // 3. No eligible rider found: increment dispatch_search_retries (NOT dispatch_attempts)
  //    and schedule bounded retry via transactional outbox, or mark UNASSIGNED.
  return await prisma.$transaction<DispatchOutcome>(async (tx) => {
    const lockedOrders = await tx.$queryRaw<LockedOrderRow[]>`
      SELECT id, restaurant_id, assigned_rider_id, status, dispatch_status, dispatch_attempts, dispatch_search_retries
      FROM orders
      WHERE id = ${job.orderId}::uuid
      FOR UPDATE
    `;
    if (lockedOrders.length === 0) {
      return { outcome: 'noop', reason: 'order_not_found' };
    }
    const ord = lockedOrders[0];

    if (ord.status !== OrderStatus.READY || ord.assigned_rider_id !== null) {
      return { outcome: 'noop', reason: 'order_not_ready_or_assigned' };
    }
    if (
      job.expectedSearchRetry !== ord.dispatch_search_retries ||
      job.attempt !== ord.dispatch_attempts + 1
    ) {
      return { outcome: 'noop', reason: 'stale_job_counters' };
    }

    const pendingOffers = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM dispatch_offers
      WHERE order_id = ${ord.id}::uuid AND status = 'PENDING'
      FOR UPDATE
    `;
    if (pendingOffers.length > 0) {
      return { outcome: 'noop', reason: 'pending_offer_exists' };
    }

    const nextSearchRetry = ord.dispatch_search_retries + 1;
    if (nextSearchRetry >= maxSearchRetries) {
      await tx.order.update({
        where: { id: ord.id },
        data: {
          dispatchSearchRetries: nextSearchRetry,
          dispatchStatus: DispatchStatus.UNASSIGNED,
        },
      });
      return { outcome: 'unassigned', reason: 'max_search_retries' };
    }

    await tx.order.update({
      where: { id: ord.id },
      data: {
        dispatchSearchRetries: nextSearchRetry,
        dispatchStatus: DispatchStatus.SEARCHING,
      },
    });

    await tx.outboxEvent.create({
      data: {
        eventType: OUTBOX_EVENT_TYPES.DISPATCH_RETRY,
        aggregateId: ord.id,
        payload: {
          orderId: ord.id,
          attempt: ord.dispatch_attempts + 1,
          expectedSearchRetry: nextSearchRetry,
          delayMs: env.DISPATCH_RETRY_BACKOFF_MS,
        },
        status: OutboxStatus.PENDING,
      },
    });

    return { outcome: 'retry_scheduled', searchRetry: nextSearchRetry };
  });
}

/**
 * Accepts a pending, unexpired offer atomically.
 * Uses PostgreSQL clock_timestamp() AFTER acquiring row locks so late acceptances
 * that waited on a lock past expiry are ALWAYS rejected with 409 OFFER_EXPIRED.
 */
export async function acceptOffer(riderId: string, offerId: string): Promise<AcceptOfferResponse> {
  const prisma = getPrisma();

  // Unlocked pre-lookup strictly to identify orderId so we preserve canonical lock order.
  const preLookup = await prisma.dispatchOffer.findUnique({
    where: { id: offerId },
    select: { orderId: true },
  });
  if (!preLookup) {
    throw new AppError(404, 'NOT_FOUND', 'Offer not found');
  }

  return await prisma.$transaction(async (tx) => {
    // Canonical lock order step 1: orders
    const lockedOrders = await tx.$queryRaw<LockedOrderRow[]>`
      SELECT id, restaurant_id, assigned_rider_id, status, dispatch_status, dispatch_attempts, dispatch_search_retries
      FROM orders
      WHERE id = ${preLookup.orderId}::uuid
      FOR UPDATE
    `;
    if (lockedOrders.length === 0) {
      throw new AppError(404, 'NOT_FOUND', 'Order not found');
    }
    const order = lockedOrders[0];

    // Canonical lock order step 2: dispatch_offers
    const lockedOffers = await tx.$queryRaw<LockedOfferRow[]>`
      SELECT id, order_id, rider_id, status, expires_at
      FROM dispatch_offers
      WHERE id = ${offerId}::uuid
      FOR UPDATE
    `;
    if (lockedOffers.length === 0) {
      throw new AppError(404, 'NOT_FOUND', 'Offer not found');
    }
    const offer = lockedOffers[0];

    if (offer.rider_id !== riderId) {
      throw new AppError(403, 'FORBIDDEN', 'Riders can only accept their own offers');
    }
    if (order.status !== OrderStatus.READY || order.assigned_rider_id !== null) {
      throw new AppError(409, 'CONFLICT', 'Order is no longer available for assignment');
    }
    if (offer.status !== OfferStatus.PENDING) {
      if (offer.status === OfferStatus.EXPIRED) {
        throw new AppError(409, 'OFFER_EXPIRED', 'Offer has expired');
      }
      throw new AppError(409, 'CONFLICT', `Offer cannot be accepted in state ${offer.status}`);
    }

    // Canonical lock order step 3: check no active assignment exists
    const activeAssignments = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM order_assignments
      WHERE order_id = ${order.id}::uuid AND active = true
      FOR UPDATE
    `;
    if (activeAssignments.length > 0) {
      throw new AppError(409, 'CONFLICT', 'Order is already assigned to another rider');
    }

    // Canonical lock order step 4: lock rider
    await tx.$queryRaw`
      SELECT id FROM riders WHERE id = ${riderId}::uuid FOR UPDATE
    `;

    // Guarded acceptance using PostgreSQL wall clock AFTER lock acquisition.
    const accepted = await tx.$executeRaw`
      UPDATE dispatch_offers
      SET status = 'ACCEPTED', responded_at = clock_timestamp()
      WHERE id = ${offerId}::uuid
        AND status = 'PENDING'
        AND expires_at > clock_timestamp()
    `;
    if (accepted !== 1) {
      const clockCheck = await tx.$queryRaw<Array<{ expired: boolean }>>`
        SELECT (${offer.expires_at} <= clock_timestamp()) AS expired
      `;
      if (clockCheck[0]?.expired) {
        throw new AppError(409, 'OFFER_EXPIRED', 'Offer has expired');
      }
      throw new AppError(409, 'CONFLICT', 'Offer could not be accepted');
    }

    const assignment = await tx.orderAssignment.create({
      data: {
        orderId: order.id,
        riderId,
        offerId,
        active: true,
      },
      select: { id: true },
    });

    // Atomic capacity transfer: reserved_count - 1, active_assignments_count + 1.
    const transferred = await tx.$executeRaw`
      UPDATE riders
      SET reserved_count = reserved_count - 1,
          active_assignments_count = active_assignments_count + 1,
          updated_at = clock_timestamp()
      WHERE id = ${riderId}::uuid AND reserved_count > 0
    `;
    if (transferred !== 1) {
      throw new AppError(409, 'CAPACITY_EXCEEDED', 'Rider reserved capacity invariant mismatch');
    }

    await tx.order.update({
      where: { id: order.id },
      data: {
        assignedRiderId: riderId,
        dispatchStatus: DispatchStatus.ASSIGNED,
      },
    });

    // Durable tracking membership + status update via Transactional Outbox.
    await tx.outboxEvent.create({
      data: {
        eventType: OUTBOX_EVENT_TYPES.TRACKING_ORDER_ACTIVATED,
        aggregateId: order.id,
        payload: {
          orderId: order.id,
          riderId,
          status: order.status,
          dispatchStatus: DispatchStatus.ASSIGNED,
        },
        status: OutboxStatus.PENDING,
      },
    });

    return {
      offer_id: offerId,
      order_id: order.id,
      status: 'ACCEPTED',
      assignment_id: assignment.id,
    };
  });
}

/**
 * Rejects a pending, unexpired offer atomically, releasing reserved_count exactly once
 * and scheduling the next dispatch attempt via transactional outbox.
 */
export async function rejectOffer(riderId: string, offerId: string): Promise<RejectOfferResponse> {
  const env = getEnv();
  const prisma = getPrisma();

  const preLookup = await prisma.dispatchOffer.findUnique({
    where: { id: offerId },
    select: { orderId: true },
  });
  if (!preLookup) {
    throw new AppError(404, 'NOT_FOUND', 'Offer not found');
  }

  return await prisma.$transaction(async (tx) => {
    // Canonical lock order: orders -> dispatch_offers -> riders
    const lockedOrders = await tx.$queryRaw<LockedOrderRow[]>`
      SELECT id, restaurant_id, assigned_rider_id, status, dispatch_status, dispatch_attempts, dispatch_search_retries
      FROM orders
      WHERE id = ${preLookup.orderId}::uuid
      FOR UPDATE
    `;
    if (lockedOrders.length === 0) {
      throw new AppError(404, 'NOT_FOUND', 'Order not found');
    }
    const order = lockedOrders[0];

    const lockedOffers = await tx.$queryRaw<LockedOfferRow[]>`
      SELECT id, order_id, rider_id, status, expires_at
      FROM dispatch_offers
      WHERE id = ${offerId}::uuid
      FOR UPDATE
    `;
    if (lockedOffers.length === 0) {
      throw new AppError(404, 'NOT_FOUND', 'Offer not found');
    }
    const offer = lockedOffers[0];

    if (offer.rider_id !== riderId) {
      throw new AppError(403, 'FORBIDDEN', 'Riders can only reject their own offers');
    }
    if (offer.status !== OfferStatus.PENDING) {
      if (offer.status === OfferStatus.EXPIRED) {
        throw new AppError(409, 'OFFER_EXPIRED', 'Offer has already expired');
      }
      throw new AppError(409, 'CONFLICT', `Offer cannot be rejected in state ${offer.status}`);
    }

    await tx.$queryRaw`
      SELECT id FROM riders WHERE id = ${riderId}::uuid FOR UPDATE
    `;

    const rejected = await tx.$executeRaw`
      UPDATE dispatch_offers
      SET status = 'REJECTED', responded_at = clock_timestamp()
      WHERE id = ${offerId}::uuid
        AND status = 'PENDING'
        AND expires_at > clock_timestamp()
    `;
    if (rejected !== 1) {
      throw new AppError(409, 'OFFER_EXPIRED', 'Offer has already expired');
    }

    await tx.$executeRaw`
      UPDATE riders
      SET reserved_count = reserved_count - 1, updated_at = clock_timestamp()
      WHERE id = ${riderId}::uuid AND reserved_count > 0
    `;

    if (order.status === OrderStatus.READY && order.assigned_rider_id === null) {
      if (order.dispatch_attempts >= env.DISPATCH_MAX_ATTEMPTS) {
        await tx.order.update({
          where: { id: order.id },
          data: { dispatchStatus: DispatchStatus.UNASSIGNED },
        });
      } else {
        await tx.order.update({
          where: { id: order.id },
          data: { dispatchStatus: DispatchStatus.SEARCHING },
        });
        await tx.outboxEvent.create({
          data: {
            eventType: OUTBOX_EVENT_TYPES.DISPATCH_RETRY,
            aggregateId: order.id,
            payload: {
              orderId: order.id,
              attempt: order.dispatch_attempts + 1,
              expectedSearchRetry: order.dispatch_search_retries,
            },
            status: OutboxStatus.PENDING,
          },
        });
      }
    }

    return {
      offer_id: offerId,
      order_id: order.id,
      status: 'REJECTED',
    };
  });
}

/**
 * Expires a single PENDING offer whose expires_at <= clock_timestamp().
 * Releases reserved_count exactly once and schedules the next dispatch attempt via outbox.
 * Returns true if this call actually transitioned the offer from PENDING -> EXPIRED.
 */
export async function expireOffer(offerId: string): Promise<boolean> {
  const env = getEnv();
  const prisma = getPrisma();

  const preLookup = await prisma.dispatchOffer.findUnique({
    where: { id: offerId },
    select: { orderId: true },
  });
  if (!preLookup) {
    return false;
  }

  return await prisma.$transaction(async (tx) => {
    // Canonical lock order: orders -> dispatch_offers -> riders
    const lockedOrders = await tx.$queryRaw<LockedOrderRow[]>`
      SELECT id, restaurant_id, assigned_rider_id, status, dispatch_status, dispatch_attempts, dispatch_search_retries
      FROM orders
      WHERE id = ${preLookup.orderId}::uuid
      FOR UPDATE
    `;
    if (lockedOrders.length === 0) {
      return false;
    }
    const order = lockedOrders[0];

    const lockedOffers = await tx.$queryRaw<LockedOfferRow[]>`
      SELECT id, order_id, rider_id, status, expires_at
      FROM dispatch_offers
      WHERE id = ${offerId}::uuid
      FOR UPDATE
    `;
    if (lockedOffers.length === 0) {
      return false;
    }
    const offer = lockedOffers[0];

    await tx.$queryRaw`
      SELECT id FROM riders WHERE id = ${offer.rider_id}::uuid FOR UPDATE
    `;

    const expired = await tx.$executeRaw`
      UPDATE dispatch_offers
      SET status = 'EXPIRED', responded_at = clock_timestamp()
      WHERE id = ${offerId}::uuid
        AND status = 'PENDING'
        AND expires_at <= clock_timestamp()
    `;
    if (expired !== 1) {
      return false; // Already accepted, rejected, cancelled, or not yet expired.
    }

    await tx.$executeRaw`
      UPDATE riders
      SET reserved_count = reserved_count - 1, updated_at = clock_timestamp()
      WHERE id = ${offer.rider_id}::uuid AND reserved_count > 0
    `;

    if (order.status === OrderStatus.READY && order.assigned_rider_id === null) {
      if (order.dispatch_attempts >= env.DISPATCH_MAX_ATTEMPTS) {
        await tx.order.update({
          where: { id: order.id },
          data: { dispatchStatus: DispatchStatus.UNASSIGNED },
        });
      } else {
        await tx.order.update({
          where: { id: order.id },
          data: { dispatchStatus: DispatchStatus.SEARCHING },
        });
        await tx.outboxEvent.create({
          data: {
            eventType: OUTBOX_EVENT_TYPES.DISPATCH_RETRY,
            aggregateId: order.id,
            payload: {
              orderId: order.id,
              attempt: order.dispatch_attempts + 1,
              expectedSearchRetry: order.dispatch_search_retries,
            },
            status: OutboxStatus.PENDING,
          },
        });
      }
    }

    return true;
  });
}

/**
 * Independent crash-safety fallback sweep for expired PENDING offers
 * whose BullMQ offer-expiry job was never scheduled or executed.
 */
export async function sweepExpiredOffers(limit = 50): Promise<number> {
  const prisma = getPrisma();
  const overdueOffers = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT id
    FROM dispatch_offers
    WHERE status = 'PENDING' AND expires_at <= clock_timestamp()
    ORDER BY expires_at ASC
    LIMIT ${limit}
  `;

  let expiredCount = 0;
  for (const row of overdueOffers) {
    const transitioned = await expireOffer(row.id);
    if (transitioned) {
      expiredCount += 1;
    }
  }
  return expiredCount;
}
