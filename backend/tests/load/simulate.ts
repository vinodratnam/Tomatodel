import http from 'http';
import { AddressInfo } from 'net';
import { DispatchStatus, OfferStatus, OrderStatus } from '@prisma/client';
import { createApp } from '../../src/app';
import { disconnectDatabase, getPrisma } from '../../src/infra/db';
import { flushPendingOutboxEvents } from '../../src/infra/outbox';
import { closeQueues, getDispatchQueue, getOfferExpiryQueue } from '../../src/infra/queues';
import { disconnectRedis, getRedis, REDIS_KEYS } from '../../src/infra/redis';
import { sweepExpiredOffers } from '../../src/modules/dispatch/dispatch.service';
import { startDispatchWorkers } from '../../src/modules/dispatch/dispatch.worker';
import { computeWebhookSignature } from '../../src/modules/payments/payments.signature';
import {
  ensureLocationConsumerGroup,
  flushRiderLocationHistoryBatch,
} from '../../src/modules/riders/riders.service';
import { closeTrackingBroker } from '../../src/modules/tracking/tracking.broker';

process.env.ENABLE_EVAL_HOOK = 'true';
if (!process.env.NODE_ENV) process.env.NODE_ENV = 'test';

const CONFIG = {
  riders: Number(process.env.LOAD_RIDERS ?? 100),
  restaurants: Number(process.env.LOAD_RESTAURANTS ?? 10),
  customers: Number(process.env.LOAD_ORDERS ?? 300),
  orders: Number(process.env.LOAD_ORDERS ?? 300),
  riderCapacity: Number(process.env.LOAD_RIDER_CAPACITY ?? 2),
  seed: Number(process.env.LOAD_SEED ?? 42),
  centerLat: 17.49,
  centerLng: 78.39,
  concurrency: Number(process.env.LOAD_CONCURRENCY ?? 20),
  drainTimeoutMs: Number(process.env.LOAD_DRAIN_TIMEOUT_MS ?? 60_000),
};

const WEBHOOK_SECRET = process.env.PAYMENT_WEBHOOK_SECRET ?? 'whsec_aiopen_r2_test';

function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Number(sorted[idx].toFixed(2));
}

async function runPool<T>(
  items: T[],
  concurrency: number,
  worker: (item: T, idx: number) => Promise<void>
) {
  let cursor = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= items.length) return;
      await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
}

async function apiJson<T = Record<string, unknown>>(
  baseUrl: string,
  method: string,
  path: string,
  options?: { token?: string; body?: unknown; rawBody?: string; headers?: Record<string, string> }
): Promise<{ status: number; data: T; latencyMs: number }> {
  const start = performance.now();
  const headers: Record<string, string> = { ...(options?.headers ?? {}) };
  if (options?.token) headers.Authorization = `Bearer ${options.token}`;

  let body: string | undefined;
  if (options?.rawBody !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = options.rawBody;
  } else if (options?.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  }

  const res = await fetch(`${baseUrl}${path}`, { method, headers, body });
  const text = await res.text();
  const latencyMs = performance.now() - start;
  let data: T;
  try {
    data = JSON.parse(text) as T;
  } catch {
    data = {} as T;
  }
  return { status: res.status, data, latencyMs };
}

interface Actor {
  id: string;
  token: string;
  capacity?: number;
}

async function main(): Promise<void> {
  const rng = createRng(CONFIG.seed);
  const prisma = getPrisma();
  const redis = getRedis();
  const app = createApp();

  const server: http.Server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  await ensureLocationConsumerGroup();
  const dispatchWorkers = startDispatchWorkers();

  const latencies: number[] = [];
  const dispatchDurations: number[] = [];
  let invalidTransitions = 0;

  let riders: Actor[] = [];
  let restaurants: Actor[] = [];
  let customers: Actor[] = [];
  const orderIds: string[] = [];
  const readyTimes = new Map<string, number>();
  const eventIds: string[] = [];
  const trackedOfferIds = new Set<string>();
  let userIdsToCleanup: string[] = [];

  // Observed peak utilization across the entire simulation run (never inferred from final state).
  let peakRiderUtilization = 0;
  let peakTotalLoad = 0;
  let peakSamples = 0;

  const samplePeakUtilization = async (riderIds: string[]) => {
    if (riderIds.length === 0) return;
    const rows = await prisma.$queryRaw<Array<{ max_util: number | null; total_load: bigint | null }>>`
      SELECT
        MAX(reserved_count + active_assignments_count) AS max_util,
        SUM(reserved_count + active_assignments_count) AS total_load
      FROM riders
      WHERE id = ANY(${riderIds}::uuid[])
    `;
    const maxUtil = Number(rows[0]?.max_util ?? 0);
    const totalLoad = Number(rows[0]?.total_load ?? 0);
    if (maxUtil > peakRiderUtilization) peakRiderUtilization = maxUtil;
    if (totalLoad > peakTotalLoad) peakTotalLoad = totalLoad;
    peakSamples += 1;
  };

  const recordLatency = (ms: number) => latencies.push(ms);

  // Background outbox relay + expiry sweep during simulation.
  let running = true;
  const outboxLoop = setInterval(() => {
    if (!running) return;
    void flushPendingOutboxEvents(100).catch(() => {});
  }, 150);
  const sweepLoop = setInterval(() => {
    if (!running) return;
    void sweepExpiredOffers(100).catch(() => {});
  }, 500);

  let removedExpiryJobs = 0;
  let remainingExpiryJobs: string[] = [];
  let inFlightOrdersAtTimeout: Array<{ id: string; status: OrderStatus; dispatchStatus: DispatchStatus }> = [];

  try {
    console.log('=== Tomato Dispatch Engine Load Simulation ===');
    console.log('Config:', CONFIG);

    // 1. Seed actors via official evaluation hook.
    const evalRes = await apiJson<{ riders: Actor[]; restaurants: Actor[]; customers: Actor[] }>(
      baseUrl,
      'POST',
      '/api/eval/actors',
      {
        body: {
          riders: CONFIG.riders,
          restaurants: CONFIG.restaurants,
          customers: CONFIG.customers,
          near: { lat: CONFIG.centerLat, lng: CONFIG.centerLng },
          rider_capacity: CONFIG.riderCapacity,
        },
      }
    );
    if (evalRes.status !== 201) {
      throw new Error(`POST /api/eval/actors failed with ${evalRes.status}`);
    }
    riders = evalRes.data.riders;
    restaurants = evalRes.data.restaurants;
    customers = evalRes.data.customers;

    const riderIds = riders.map((r) => r.id);
    const restaurantIds = restaurants.map((r) => r.id);
    const customerIds = customers.map((c) => c.id);

    const [rUsers, restUsers, cUsers] = await Promise.all([
      prisma.rider.findMany({ where: { id: { in: riderIds } }, select: { userId: true } }),
      prisma.restaurant.findMany({ where: { id: { in: restaurantIds } }, select: { userId: true } }),
      prisma.customer.findMany({ where: { id: { in: customerIds } }, select: { userId: true } }),
    ]);
    userIdsToCleanup = [
      ...rUsers.map((x) => x.userId),
      ...restUsers.map((x) => x.userId),
      ...cUsers.map((x) => x.userId),
    ];

    // Assign deterministic positions to all 100 riders around the city center.
    const riderCoords = new Map<string, { lat: number; lng: number }>();
    for (const rider of riders) {
      riderCoords.set(rider.id, {
        lat: CONFIG.centerLat + (rng() - 0.5) * 0.04,
        lng: CONFIG.centerLng + (rng() - 0.5) * 0.04,
      });
    }

    const pingAllRiders = async () => {
      await runPool(riders, CONFIG.concurrency, async (rider) => {
        const pos = riderCoords.get(rider.id)!;
        pos.lat += (rng() - 0.5) * 0.002;
        pos.lng += (rng() - 0.5) * 0.002;
        const res = await apiJson(baseUrl, 'POST', `/api/riders/${rider.id}/location`, {
          token: rider.token,
          body: { lat: pos.lat, lng: pos.lng, heading: Math.floor(rng() * 360), speed: 15 + rng() * 20 },
        });
        recordLatency(res.latencyMs);
      });
    };

    // Initial location burst so all 100 riders are online in Redis GEO.
    await pingAllRiders();

    // Periodic 5-second rider movement loop + utilization sampler.
    const moveTimer = setInterval(() => {
      if (!running) return;
      void pingAllRiders();
    }, 5000);
    const peakTimer = setInterval(() => {
      if (!running) return;
      void samplePeakUtilization(riderIds).catch(() => {});
    }, 250);

    try {
      // 2. Create 300 orders concurrently, pay via signed HMAC webhook, accept, and mark READY.
      await runPool(customers, CONFIG.concurrency, async (customer, idx) => {
        const restaurant = restaurants[idx % restaurants.length];
        const total = Number((150 + Math.floor(rng() * 600)).toFixed(2));
        const createRes = await apiJson<{ id: string }>(baseUrl, 'POST', '/api/orders', {
          token: customer.token,
          headers: { 'Idempotency-Key': `sim-${CONFIG.seed}-${idx}` },
          body: {
            restaurantId: restaurant.id,
            total,
            dropoffLat: CONFIG.centerLat + (rng() - 0.5) * 0.05,
            dropoffLng: CONFIG.centerLng + (rng() - 0.5) * 0.05,
          },
        });
        recordLatency(createRes.latencyMs);
        if (createRes.status !== 201) {
          throw new Error(`Order creation failed: ${createRes.status}`);
        }
        const orderId = createRes.data.id;
        orderIds.push(orderId);

        const eventId = `sim_evt_${CONFIG.seed}_${idx}`;
        eventIds.push(eventId);
        const rawBody = JSON.stringify({
          id: eventId,
          type: 'payment.succeeded',
          data: { order_id: orderId, amount: total },
        });
        const ts = Math.floor(Date.now() / 1000);
        const sig = computeWebhookSignature(WEBHOOK_SECRET, ts, Buffer.from(rawBody, 'utf8'));
        const payRes = await apiJson(baseUrl, 'POST', '/api/payments/webhook', {
          rawBody,
          headers: { 'X-Signature': `t=${ts},v1=${sig}` },
        });
        recordLatency(payRes.latencyMs);

        const acceptRes = await apiJson(baseUrl, 'POST', `/api/orders/${orderId}/status`, {
          token: restaurant.token,
          body: { status: OrderStatus.ACCEPTED },
        });
        recordLatency(acceptRes.latencyMs);
        if (acceptRes.status !== 200) invalidTransitions += 1;

        const readyStart = performance.now();
        const readyRes = await apiJson(baseUrl, 'POST', `/api/orders/${orderId}/status`, {
          token: restaurant.token,
          body: { status: OrderStatus.READY },
        });
        recordLatency(readyRes.latencyMs);
        if (readyRes.status !== 200) invalidTransitions += 1;
        readyTimes.set(orderId, readyStart);
      });

      await samplePeakUtilization(riderIds);

      // 3. Drive rider responses & deterministically complete all assigned orders through PICKED_UP -> DELIVERED.
      const riderById = new Map(riders.map((r) => [r.id, r]));
      const expiredTouched = new Set<string>();
      const drainDeadline = Date.now() + CONFIG.drainTimeoutMs;

      while (Date.now() < drainDeadline) {
        await flushPendingOutboxEvents(200);
        await sweepExpiredOffers(200);
        await samplePeakUtilization(riderIds);

        await runPool(riders, CONFIG.concurrency, async (rider) => {
          const offersRes = await apiJson<{ offers: Array<{ offer_id: string; order_id: string }> }>(
            baseUrl,
            'GET',
            `/api/riders/${rider.id}/offers`,
            { token: rider.token }
          );
          recordLatency(offersRes.latencyMs);

          for (const offer of offersRes.data.offers ?? []) {
            trackedOfferIds.add(offer.offer_id);
            const roll = rng();
            if (roll < 0.7) {
              const accRes = await apiJson(
                baseUrl,
                'POST',
                `/api/riders/${rider.id}/offers/${offer.offer_id}/accept`,
                { token: rider.token }
              );
              recordLatency(accRes.latencyMs);
              if (accRes.status === 200) {
                const rt = readyTimes.get(offer.order_id);
                if (rt !== undefined) dispatchDurations.push(performance.now() - rt);
              }
            } else if (roll < 0.85) {
              const rejRes = await apiJson(
                baseUrl,
                'POST',
                `/api/riders/${rider.id}/offers/${offer.offer_id}/reject`,
                { token: rider.token }
              );
              recordLatency(rejRes.latencyMs);
            } else if (!expiredTouched.has(offer.offer_id)) {
              expiredTouched.add(offer.offer_id);
              await prisma.dispatchOffer.updateMany({
                where: { id: offer.offer_id, status: OfferStatus.PENDING },
                data: { expiresAt: new Date(Date.now() - 1000) },
              });
            }
          }
        });

        await samplePeakUtilization(riderIds);

        // Deterministically advance every active order through the real API state machine (no skipping).
        const activeAssignments = await prisma.orderAssignment.findMany({
          where: { active: true, orderId: { in: orderIds } },
          include: { order: { select: { id: true, status: true } } },
        });
        await runPool(activeAssignments, CONFIG.concurrency, async (asgn) => {
          const rider = riderById.get(asgn.riderId);
          if (!rider) return;
          if (asgn.order.status === OrderStatus.READY) {
            const res = await apiJson(baseUrl, 'POST', `/api/orders/${asgn.orderId}/status`, {
              token: rider.token,
              body: { status: OrderStatus.PICKED_UP },
            });
            recordLatency(res.latencyMs);
            if (res.status !== 200) invalidTransitions += 1;
          } else if (asgn.order.status === OrderStatus.PICKED_UP) {
            const res = await apiJson(baseUrl, 'POST', `/api/orders/${asgn.orderId}/status`, {
              token: rider.token,
              body: { status: OrderStatus.DELIVERED },
            });
            recordLatency(res.latencyMs);
            if (res.status !== 200) invalidTransitions += 1;
          }
        });

        // Stop once every order is terminal (DELIVERED/CANCELLED) or explicitly UNASSIGNED and no offers are pending.
        const [inFlightOrders, pendingOffers] = await Promise.all([
          prisma.order.count({
            where: {
              id: { in: orderIds },
              status: { notIn: [OrderStatus.DELIVERED, OrderStatus.CANCELLED] },
              dispatchStatus: { not: DispatchStatus.UNASSIGNED },
            },
          }),
          prisma.dispatchOffer.count({
            where: { orderId: { in: orderIds }, status: OfferStatus.PENDING },
          }),
        ]);
        if (inFlightOrders === 0 && pendingOffers === 0) {
          break;
        }

        await new Promise((r) => setTimeout(r, 250));
      }

      // Final drain pass + capture any orders still in flight if timeout was reached.
      await flushPendingOutboxEvents(200);
      await sweepExpiredOffers(200);
      await flushRiderLocationHistoryBatch({ batchSize: 500 });

      inFlightOrdersAtTimeout = await prisma.order.findMany({
        where: {
          id: { in: orderIds },
          status: { notIn: [OrderStatus.DELIVERED, OrderStatus.CANCELLED] },
          dispatchStatus: { not: DispatchStatus.UNASSIGNED },
        },
        select: { id: true, status: true, dispatchStatus: true },
      });
    } finally {
      clearInterval(moveTimer);
      clearInterval(peakTimer);
    }

    running = false;
    clearInterval(outboxLoop);
    clearInterval(sweepLoop);

    // Collect every offer ID ever created for these simulation orders (for exact scoped BullMQ cleanup).
    const allSimOffers = await prisma.dispatchOffer.findMany({
      where: { orderId: { in: orderIds } },
      select: { id: true },
    });
    for (const o of allSimOffers) {
      trackedOfferIds.add(o.id);
    }

    // 4. Direct PostgreSQL invariant assertions on simulation entities ONLY.
    const [
      ordersSummary,
      offersSummary,
      duplicateActiveRows,
      capacityViolations,
      negativeCounters,
      riderMismatches,
      finalMaxUtilRow,
      dispatchCounts,
      expiryCountsBeforeCleanup,
      streamLen,
    ] = await Promise.all([
      prisma.order.groupBy({
        by: ['dispatchStatus'],
        where: { id: { in: orderIds } },
        _count: { _all: true },
      }),
      prisma.dispatchOffer.groupBy({
        by: ['status'],
        where: { orderId: { in: orderIds } },
        _count: { _all: true },
      }),
      prisma.$queryRaw<Array<{ order_id: string; cnt: bigint }>>`
        SELECT order_id, COUNT(*) AS cnt
        FROM order_assignments
        WHERE active = true AND order_id = ANY(${orderIds}::uuid[])
        GROUP BY order_id
        HAVING COUNT(*) > 1
      `,
      prisma.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM riders
        WHERE id = ANY(${riderIds}::uuid[])
          AND (reserved_count + active_assignments_count) > capacity
      `,
      prisma.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM riders
        WHERE id = ANY(${riderIds}::uuid[])
          AND (reserved_count < 0 OR active_assignments_count < 0)
      `,
      prisma.$queryRaw<
        Array<{
          id: string;
          reserved_count: number;
          actual_pending: bigint;
          active_assignments_count: number;
          actual_active: bigint;
        }>
      >`
        SELECT
          r.id,
          r.reserved_count,
          COALESCE(p.cnt, 0) AS actual_pending,
          r.active_assignments_count,
          COALESCE(a.cnt, 0) AS actual_active
        FROM riders r
        LEFT JOIN (
          SELECT rider_id, COUNT(*) AS cnt FROM dispatch_offers WHERE status = 'PENDING' GROUP BY rider_id
        ) p ON p.rider_id = r.id
        LEFT JOIN (
          SELECT rider_id, COUNT(*) AS cnt FROM order_assignments WHERE active = true GROUP BY rider_id
        ) a ON a.rider_id = r.id
        WHERE r.id = ANY(${riderIds}::uuid[])
          AND (r.reserved_count != COALESCE(p.cnt, 0) OR r.active_assignments_count != COALESCE(a.cnt, 0))
      `,
      prisma.$queryRaw<Array<{ max_util: number | null }>>`
        SELECT MAX(reserved_count + active_assignments_count) AS max_util
        FROM riders WHERE id = ANY(${riderIds}::uuid[])
      `,
      getDispatchQueue().getJobCounts('waiting', 'active', 'delayed', 'failed'),
      getOfferExpiryQueue().getJobCounts('waiting', 'active', 'delayed', 'failed'),
      redis.xlen(REDIS_KEYS.riderLocationBuffer),
    ]);

    const deliveredCount = await prisma.order.count({
      where: { id: { in: orderIds }, status: OrderStatus.DELIVERED },
    });

    // 5. Remove ONLY simulation-created delayed offer-expiry jobs (never obliterate/drain).
    const expiryQueue = getOfferExpiryQueue();
    for (const offerId of trackedOfferIds) {
      const jobId = `expiry-${offerId}`;
      try {
        const job = await expiryQueue.getJob(jobId);
        if (job) {
          await job.remove();
          removedExpiryJobs += 1;
        }
      } catch {
        remainingExpiryJobs.push(jobId);
      }
    }

    // Verify tracked simulation jobs are actually gone.
    for (const offerId of trackedOfferIds) {
      const jobId = `expiry-${offerId}`;
      const stillThere = await expiryQueue.getJob(jobId);
      if (stillThere && !remainingExpiryJobs.includes(jobId)) {
        remainingExpiryJobs.push(jobId);
      }
    }

    latencies.sort((a, b) => a - b);
    dispatchDurations.sort((a, b) => a - b);

    const byDispatch = Object.fromEntries(ordersSummary.map((s) => [s.dispatchStatus, s._count._all]));
    const byOffer = Object.fromEntries(offersSummary.map((s) => [s.status, s._count._all]));
    const totalFleetCapacity = CONFIG.riders * CONFIG.riderCapacity;

    const report = {
      orders: {
        totalCreated: orderIds.length,
        assigned: byDispatch[DispatchStatus.ASSIGNED] ?? 0,
        delivered: deliveredCount,
        unassigned: byDispatch[DispatchStatus.UNASSIGNED] ?? 0,
        searching: byDispatch[DispatchStatus.SEARCHING] ?? 0,
        offered: byDispatch[DispatchStatus.OFFERED] ?? 0,
        inFlightAtTimeout: inFlightOrdersAtTimeout,
      },
      offers: {
        total: Object.values(byOffer).reduce((a, b) => a + b, 0),
        accepted: byOffer[OfferStatus.ACCEPTED] ?? 0,
        rejected: byOffer[OfferStatus.REJECTED] ?? 0,
        expired: byOffer[OfferStatus.EXPIRED] ?? 0,
        pending: byOffer[OfferStatus.PENDING] ?? 0,
      },
      utilization: {
        peakRiderUtilization,
        configuredRiderCapacity: CONFIG.riderCapacity,
        peakRiderUtilizationPercent: Number(
          ((peakRiderUtilization / CONFIG.riderCapacity) * 100).toFixed(2)
        ),
        peakFleetLoad: peakTotalLoad,
        totalFleetCapacity,
        peakFleetUtilizationPercent: Number(
          ((peakTotalLoad / totalFleetCapacity) * 100).toFixed(2)
        ),
        samplesCollected: peakSamples,
        endOfRunMaxRiderUtilization: finalMaxUtilRow[0]?.max_util ?? 0,
      },
      invariants: {
        duplicateActiveAssignments: duplicateActiveRows.length,
        riderCapacityViolations: capacityViolations.length,
        negativeCounters: negativeCounters.length,
        counterMismatches: riderMismatches.length,
        invalidOrderStateTransitions: invalidTransitions,
      },
      latencyMs: {
        apiP50: percentile(latencies, 50),
        apiP95: percentile(latencies, 95),
        apiP99: percentile(latencies, 99),
        dispatchP50: percentile(dispatchDurations, 50),
        dispatchP95: percentile(dispatchDurations, 95),
      },
      queuesAndCleanup: {
        dispatchOrders: dispatchCounts,
        offerExpiryBeforeCleanup: expiryCountsBeforeCleanup,
        trackedOfferJobsRemoved: removedExpiryJobs,
        trackedOfferJobsRemaining: remainingExpiryJobs.length,
        locationStreamBacklog: streamLen,
      },
    };

    console.log('\n=== Simulation Report ===');
    console.log(JSON.stringify(report, null, 2));

    const failedInvariants =
      duplicateActiveRows.length > 0 ||
      capacityViolations.length > 0 ||
      negativeCounters.length > 0 ||
      riderMismatches.length > 0 ||
      invalidTransitions > 0 ||
      remainingExpiryJobs.length > 0 ||
      inFlightOrdersAtTimeout.length > 0;

    if (failedInvariants) {
      console.error('FAILED: One or more invariants or cleanup assertions failed!');
      if (remainingExpiryJobs.length > 0) {
        console.error('Remaining tracked expiry jobs:', remainingExpiryJobs);
      }
      if (inFlightOrdersAtTimeout.length > 0) {
        console.error('In-flight orders at timeout:', inFlightOrdersAtTimeout);
      }
      process.exitCode = 1;
    } else {
      console.log('\nALL DATABASE CONSISTENCY INVARIANTS AND CLEANUP CHECKS PASSED.');
    }
  } finally {
    running = false;
    clearInterval(outboxLoop);
    clearInterval(sweepLoop);

    try {
      await dispatchWorkers.close();
      await closeTrackingBroker();
      await new Promise<void>((resolve) => server.close(() => resolve()));

      const riderIds = riders.map((r) => r.id);
      if (orderIds.length > 0) {
        await prisma.outboxEvent.deleteMany({ where: { aggregateId: { in: orderIds } } });
        await prisma.orderAssignment.deleteMany({ where: { orderId: { in: orderIds } } });
        if (trackedOfferIds.size > 0) {
          await prisma.outboxEvent.deleteMany({
            where: { aggregateId: { in: Array.from(trackedOfferIds) } },
          });
        }
        await prisma.dispatchOffer.deleteMany({ where: { orderId: { in: orderIds } } });
        await prisma.paymentWebhookEvent.deleteMany({ where: { eventId: { in: eventIds } } });
        await prisma.payment.deleteMany({ where: { orderId: { in: orderIds } } });
        await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
      }
      if (riderIds.length > 0) {
        await prisma.riderLocationHistory.deleteMany({ where: { riderId: { in: riderIds } } });
        const pipeline = redis.pipeline();
        for (const id of riderIds) {
          pipeline.zrem(REDIS_KEYS.ridersGeo, id);
          pipeline.del(REDIS_KEYS.riderState(id), REDIS_KEYS.riderActiveOrders(id));
        }
        await pipeline.exec();
      }
      if (userIdsToCleanup.length > 0) {
        await prisma.user.deleteMany({ where: { id: { in: userIdsToCleanup } } });
      }
    } finally {
      await Promise.allSettled([closeQueues(), disconnectRedis(), disconnectDatabase()]);
    }
  }
}

main().catch((err) => {
  console.error('Load simulation error:', err);
  process.exit(1);
});
