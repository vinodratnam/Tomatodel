import { DispatchStatus, OfferStatus, OrderStatus, OutboxStatus, PaymentStatus } from '@prisma/client';
import request from 'supertest';
import { createApp } from '../../src/app';
import { disconnectDatabase, getPrisma } from '../../src/infra/db';
import { flushPendingOutboxEvents, OUTBOX_EVENT_TYPES } from '../../src/infra/outbox';
import { closeQueues, getDispatchQueue, getOfferExpiryQueue } from '../../src/infra/queues';
import { disconnectRedis, getRedis, REDIS_KEYS } from '../../src/infra/redis';
import {
  acceptOffer,
  dispatchOrder,
  expireOffer,
  rejectOffer,
  sweepExpiredOffers,
} from '../../src/modules/dispatch/dispatch.service';

process.env.NODE_ENV = 'test';
process.env.ENABLE_EVAL_HOOK = 'true';

describe('Dispatch Engine & Rider Offers (PostgreSQL + Redis Integration)', () => {
  const app = createApp();
  const prisma = getPrisma();
  const redis = getRedis();

  let restaurantId: string;
  let customerId: string;
  let customerToken: string;
  let rider1Id: string;
  let rider1Token: string;
  let rider2Id: string;
  let rider2Token: string;
  let rider3Id: string;
  let rider3Token: string;
  const userIdsToCleanup: string[] = [];

  beforeAll(async () => {
    const evalRes = await request(app).post('/api/eval/actors').send({
      riders: 3,
      restaurants: 1,
      customers: 1,
      near: { lat: 17.49, lng: 78.39 },
      rider_capacity: 1,
    });
    expect(evalRes.status).toBe(201);

    restaurantId = evalRes.body.restaurants[0].id;
    customerId = evalRes.body.customers[0].id;
    customerToken = evalRes.body.customers[0].token;
    rider1Id = evalRes.body.riders[0].id;
    rider1Token = evalRes.body.riders[0].token;
    rider2Id = evalRes.body.riders[1].id;
    rider2Token = evalRes.body.riders[1].token;
    rider3Id = evalRes.body.riders[2].id;
    rider3Token = evalRes.body.riders[2].token;

    // Anchor restaurant exactly at (17.49, 78.39) for deterministic distance ranking.
    await prisma.restaurant.update({
      where: { id: restaurantId },
      data: { lat: 17.49, lng: 78.39 },
    });

    const [customers, restaurants, riders] = await Promise.all([
      prisma.customer.findMany({ where: { id: customerId }, select: { userId: true } }),
      prisma.restaurant.findMany({ where: { id: restaurantId }, select: { userId: true } }),
      prisma.rider.findMany({ where: { id: { in: [rider1Id, rider2Id, rider3Id] } }, select: { userId: true } }),
    ]);
    userIdsToCleanup.push(
      ...customers.map((c) => c.userId),
      ...restaurants.map((r) => r.userId),
      ...riders.map((r) => r.userId)
    );
  });

  beforeEach(async () => {
    const orders = await prisma.order.findMany({ where: { customerId }, select: { id: true } });
    const orderIds = orders.map((o) => o.id);
    if (orderIds.length > 0) {
      await prisma.outboxEvent.deleteMany({});
      await prisma.orderAssignment.deleteMany({ where: { orderId: { in: orderIds } } });
      await prisma.dispatchOffer.deleteMany({ where: { orderId: { in: orderIds } } });
      await prisma.payment.deleteMany({ where: { orderId: { in: orderIds } } });
      await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
    }

    await prisma.rider.updateMany({
      where: { id: { in: [rider1Id, rider2Id, rider3Id] } },
      data: { reservedCount: 0, activeAssignmentsCount: 0, isActive: true, capacity: 1 },
    });

    await redis.del(
      REDIS_KEYS.ridersGeo,
      REDIS_KEYS.riderState(rider1Id),
      REDIS_KEYS.riderState(rider2Id),
      REDIS_KEYS.riderState(rider3Id),
      REDIS_KEYS.riderLocationBuffer
    );
  });

  afterAll(async () => {
    try {
      const orders = await prisma.order.findMany({ where: { customerId }, select: { id: true } });
      const orderIds = orders.map((o) => o.id);
      if (orderIds.length > 0) {
        await prisma.outboxEvent.deleteMany({});
        await prisma.orderAssignment.deleteMany({ where: { orderId: { in: orderIds } } });
        await prisma.dispatchOffer.deleteMany({ where: { orderId: { in: orderIds } } });
        await prisma.payment.deleteMany({ where: { orderId: { in: orderIds } } });
        await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
      }
      await prisma.user.deleteMany({ where: { id: { in: userIdsToCleanup } } });
    } finally {
      await Promise.allSettled([closeQueues(), disconnectRedis(), disconnectDatabase()]);
    }
  });

  async function createReadyOrder(key: string): Promise<string> {
    const res = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', key)
      .send({ restaurantId, total: 250, dropoffLat: 17.5, dropoffLng: 78.4 });
    expect(res.status).toBe(201);

    await prisma.order.update({
      where: { id: res.body.id },
      data: {
        status: OrderStatus.READY,
        paymentStatus: PaymentStatus.PAID,
        dispatchStatus: DispatchStatus.SEARCHING,
      },
    });
    return res.body.id;
  }

  async function pingRider(riderId: string, token: string, lat: number, lng: number) {
    const res = await request(app)
      .post(`/api/riders/${riderId}/location`)
      .set('Authorization', `Bearer ${token}`)
      .send({ lat, lng });
    expect(res.status).toBe(200);
  }

  it('selects nearest eligible rider, reserves capacity, returns exact GET offers shape, and accepts atomically', async () => {
    const orderId = await createReadyOrder('disp-happy-1');

    // rider1 is closest (inactive -> excluded), rider2 is next (online, eligible), rider3 is farthest
    await prisma.rider.update({ where: { id: rider1Id }, data: { isActive: false } });
    await pingRider(rider1Id, rider1Token, 17.4901, 78.3901);
    await pingRider(rider2Id, rider2Token, 17.492, 78.392);
    await pingRider(rider3Id, rider3Token, 17.498, 78.398);

    const dispatchRes = await dispatchOrder({ orderId, attempt: 1, expectedSearchRetry: 0 });
    expect(dispatchRes.outcome).toBe('offered');
    if (dispatchRes.outcome !== 'offered') return;
    expect(dispatchRes.riderId).toBe(rider2Id);
    expect(dispatchRes.attempt).toBe(1);

    // Verify reserved_count incremented and OFFER_EXPIRY_SCHEDULE outbox event persisted atomically.
    const r2Before = await prisma.rider.findUnique({ where: { id: rider2Id } });
    expect(r2Before!.reservedCount).toBe(1);
    expect(r2Before!.activeAssignmentsCount).toBe(0);

    const expiryOutbox = await prisma.outboxEvent.findFirst({
      where: { aggregateId: dispatchRes.offerId, eventType: OUTBOX_EVENT_TYPES.OFFER_EXPIRY_SCHEDULE },
    });
    expect(expiryOutbox).not.toBeNull();
    expect(expiryOutbox!.status).toBe(OutboxStatus.PENDING);

    // Exact GET /api/riders/:id/offers contract.
    const offersRes = await request(app)
      .get(`/api/riders/${rider2Id}/offers`)
      .set('Authorization', `Bearer ${rider2Token}`);
    expect(offersRes.status).toBe(200);
    expect(offersRes.body).toEqual({
      offers: [{ offer_id: dispatchRes.offerId, order_id: orderId }],
    });

    // Accept atomically transfers reserved_count -> active_assignments_count.
    const acceptRes = await request(app)
      .post(`/api/riders/${rider2Id}/offers/${dispatchRes.offerId}/accept`)
      .set('Authorization', `Bearer ${rider2Token}`);
    expect(acceptRes.status).toBe(200);
    expect(acceptRes.body.status).toBe('ACCEPTED');
    expect(acceptRes.body.order_id).toBe(orderId);

    const [r2After, orderAfter, assignment] = await Promise.all([
      prisma.rider.findUnique({ where: { id: rider2Id } }),
      prisma.order.findUnique({ where: { id: orderId } }),
      prisma.orderAssignment.findFirst({ where: { orderId, active: true } }),
    ]);
    expect(r2After!.reservedCount).toBe(0);
    expect(r2After!.activeAssignmentsCount).toBe(1);
    expect(orderAfter!.assignedRiderId).toBe(rider2Id);
    expect(orderAfter!.dispatchStatus).toBe(DispatchStatus.ASSIGNED);
    expect(assignment).not.toBeNull();

    // Flush and clean outbox jobs created by this test.
    await flushPendingOutboxEvents();
    const expiryJob = await getOfferExpiryQueue().getJob(`expiry-${dispatchRes.offerId}`);
    if (expiryJob) await expiryJob.remove();
  });

  it('rejects duplicate/stale dispatch jobs via BOTH attempt and expectedSearchRetry guards', async () => {
    const orderId = await createReadyOrder('disp-stale-job');
    await pingRider(rider1Id, rider1Token, 17.491, 78.391);
    await pingRider(rider2Id, rider2Token, 17.492, 78.392);

    // First job creates offer #1 (dispatchAttempts = 1, dispatchSearchRetries = 0).
    const first = await dispatchOrder({ orderId, attempt: 1, expectedSearchRetry: 0 });
    expect(first.outcome).toBe('offered');
    if (first.outcome !== 'offered') return;

    // Duplicate of the same job returns safe no-op.
    const dup = await dispatchOrder({ orderId, attempt: 1, expectedSearchRetry: 0 });
    expect(dup.outcome).toBe('noop');

    // Expire offer #1 so pending offer disappears, but attempt 1 is ALREADY consumed.
    await prisma.dispatchOffer.update({
      where: { id: first.offerId },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect(await expireOffer(first.offerId)).toBe(true);

    // Old stale job (expectedSearchRetry STILL 0, attempt 1) MUST be ignored (no unintended offer).
    const staleOld = await dispatchOrder({ orderId, attempt: 1, expectedSearchRetry: 0 });
    expect(staleOld).toEqual({ outcome: 'noop', reason: 'stale_job_counters' });

    // Correct next job (attempt 2, expectedSearchRetry 0) succeeds and excludes expired rider1.
    const next = await dispatchOrder({ orderId, attempt: 2, expectedSearchRetry: 0 });
    expect(next.outcome).toBe('offered');
    if (next.outcome === 'offered') {
      expect(next.riderId).toBe(rider2Id);
      expect(next.attempt).toBe(2);
    }
  });

  it('handles no eligible riders with bounded dispatch_search_retries (leaving dispatch_attempts untouched)', async () => {
    const orderId = await createReadyOrder('disp-no-rider');

    // Retry 0 -> 1 (schedules DISPATCH_RETRY outbox event, dispatch_attempts stays 0)
    const r1 = await dispatchOrder({ orderId, attempt: 1, expectedSearchRetry: 0 }, { maxSearchRetries: 2 });
    expect(r1).toEqual({ outcome: 'retry_scheduled', searchRetry: 1 });

    // Duplicate delivery of expectedSearchRetry=0 is a safe no-op.
    const dup = await dispatchOrder({ orderId, attempt: 1, expectedSearchRetry: 0 }, { maxSearchRetries: 2 });
    expect(dup.outcome).toBe('noop');

    // Retry 1 -> 2 hits maxSearchRetries -> UNASSIGNED.
    const r2 = await dispatchOrder({ orderId, attempt: 1, expectedSearchRetry: 1 }, { maxSearchRetries: 2 });
    expect(r2).toEqual({ outcome: 'unassigned', reason: 'max_search_retries' });

    const order = await prisma.order.findUnique({ where: { id: orderId } });
    expect(order!.dispatchAttempts).toBe(0);
    expect(order!.dispatchSearchRetries).toBe(2);
    expect(order!.dispatchStatus).toBe(DispatchStatus.UNASSIGNED);

    await flushPendingOutboxEvents();
    const retryJob = await getDispatchQueue().getJob(`dispatch-${orderId}-a1-s1`);
    if (retryJob) await retryJob.remove();
  });

  it('rejects an offer atomically, releases reserved_count once, and queues DISPATCH_RETRY via outbox', async () => {
    const orderId = await createReadyOrder('disp-reject-1');
    await pingRider(rider1Id, rider1Token, 17.491, 78.391);
    await pingRider(rider2Id, rider2Token, 17.492, 78.392);

    const first = await dispatchOrder({ orderId, attempt: 1, expectedSearchRetry: 0 });
    expect(first.outcome).toBe('offered');
    if (first.outcome !== 'offered') return;

    const rejectRes = await request(app)
      .post(`/api/riders/${rider1Id}/offers/${first.offerId}/reject`)
      .set('Authorization', `Bearer ${rider1Token}`);
    expect(rejectRes.status).toBe(200);
    expect(rejectRes.body.status).toBe('REJECTED');

    // Second reject fails and does not double-release capacity.
    const rejectAgain = await request(app)
      .post(`/api/riders/${rider1Id}/offers/${first.offerId}/reject`)
      .set('Authorization', `Bearer ${rider1Token}`);
    expect(rejectAgain.status).toBe(409);

    const r1After = await prisma.rider.findUnique({ where: { id: rider1Id } });
    expect(r1After!.reservedCount).toBe(0);

    const retryOutbox = await prisma.outboxEvent.findFirst({
      where: { aggregateId: orderId, eventType: OUTBOX_EVENT_TYPES.DISPATCH_RETRY },
    });
    expect(retryOutbox).not.toBeNull();

    const next = await dispatchOrder({ orderId, attempt: 2, expectedSearchRetry: 0 });
    expect(next.outcome).toBe('offered');
    if (next.outcome === 'offered') {
      expect(next.riderId).toBe(rider2Id);
    }
  });

  it('blocks late acceptance that waits on a row lock until after expires_at (clock_timestamp proof)', async () => {
    const orderId = await createReadyOrder('disp-lock-wait-expiry');
    await pingRider(rider1Id, rider1Token, 17.491, 78.391);

    const first = await dispatchOrder({ orderId, attempt: 1, expectedSearchRetry: 0 });
    expect(first.outcome).toBe('offered');
    if (first.outcome !== 'offered') return;

    // Set expires_at 300ms in the future.
    await prisma.dispatchOffer.update({
      where: { id: first.offerId },
      data: { expiresAt: new Date(Date.now() + 300) },
    });

    let releaseLock!: () => void;
    const lockAcquired = new Promise<void>((resolve) => {
      void prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId}::uuid FOR UPDATE`;
        resolve();
        await new Promise<void>((res) => {
          releaseLock = res;
        });
      });
    });

    await lockAcquired;

    // Start acceptance BEFORE expiry; it will block waiting for the orders row lock.
    const acceptPromise = acceptOffer(rider1Id, first.offerId);

    // Hold lock until past expires_at.
    await new Promise((r) => setTimeout(r, 450));
    releaseLock();

    await expect(acceptPromise).rejects.toMatchObject({
      statusCode: 409,
      code: 'OFFER_EXPIRED',
    });

    const assignment = await prisma.orderAssignment.findFirst({ where: { orderId, active: true } });
    expect(assignment).toBeNull();
  });

  it('enforces concurrency invariants across competing workers, orders, and accept/expiry races', async () => {
    // A. Two workers dispatch one order -> exactly 1 offer created.
    const orderA = await createReadyOrder('disp-conc-workers');
    await pingRider(rider1Id, rider1Token, 17.491, 78.391);
    const workerResults = await Promise.all([
      dispatchOrder({ orderId: orderA, attempt: 1, expectedSearchRetry: 0 }),
      dispatchOrder({ orderId: orderA, attempt: 1, expectedSearchRetry: 0 }),
    ]);
    expect(workerResults.filter((r) => r.outcome === 'offered')).toHaveLength(1);
    expect(workerResults.filter((r) => r.outcome === 'noop')).toHaveLength(1);
    expect(await prisma.dispatchOffer.count({ where: { orderId: orderA, status: OfferStatus.PENDING } })).toBe(1);

    // B. Same rider accepts same offer twice concurrently -> exactly 1 active assignment.
    const offeredA = workerResults.find((r) => r.outcome === 'offered')!;
    if (offeredA.outcome === 'offered') {
      const accepts = await Promise.allSettled([
        acceptOffer(rider1Id, offeredA.offerId),
        acceptOffer(rider1Id, offeredA.offerId),
      ]);
      expect(accepts.filter((a) => a.status === 'fulfilled')).toHaveLength(1);
      expect(accepts.filter((a) => a.status === 'rejected')).toHaveLength(1);
      const r1 = await prisma.rider.findUnique({ where: { id: rider1Id } });
      expect(r1!.reservedCount).toBe(0);
      expect(r1!.activeAssignmentsCount).toBe(1);
    }

    // C. Two orders compete for rider2's single capacity slot -> exactly 1 offered, 1 retries/unassigned.
    const orderB = await createReadyOrder('disp-conc-cap-1');
    const orderC = await createReadyOrder('disp-conc-cap-2');
    await pingRider(rider2Id, rider2Token, 17.492, 78.392);
    const compResults = await Promise.all([
      dispatchOrder({ orderId: orderB, attempt: 1, expectedSearchRetry: 0 }),
      dispatchOrder({ orderId: orderC, attempt: 1, expectedSearchRetry: 0 }),
    ]);
    expect(compResults.filter((r) => r.outcome === 'offered')).toHaveLength(1);
    expect(
      compResults.filter((r) => r.outcome === 'retry_scheduled' || r.outcome === 'unassigned')
    ).toHaveLength(1);
    expect(
      await prisma.dispatchOffer.count({
        where: { riderId: rider2Id, status: OfferStatus.PENDING },
      })
    ).toBe(1);
    const r2 = await prisma.rider.findUnique({ where: { id: rider2Id } });
    expect(r2!.reservedCount).toBe(1);
    expect(r2!.reservedCount + r2!.activeAssignmentsCount).toBeLessThanOrEqual(r2!.capacity);

    // D. sweepExpiredOffers recovers overdue PENDING offers without any BullMQ job.
    const orderD = await createReadyOrder('disp-sweep-1');
    await pingRider(rider3Id, rider3Token, 17.493, 78.393);
    const offeredD = await dispatchOrder({ orderId: orderD, attempt: 1, expectedSearchRetry: 0 });
    expect(offeredD.outcome).toBe('offered');
    if (offeredD.outcome === 'offered') {
      await prisma.dispatchOffer.update({
        where: { id: offeredD.offerId },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      const swept = await sweepExpiredOffers();
      expect(swept).toBeGreaterThanOrEqual(1);
      const offerAfterSweep = await prisma.dispatchOffer.findUnique({ where: { id: offeredD.offerId } });
      expect(offerAfterSweep!.status).toBe(OfferStatus.EXPIRED);
      const r3 = await prisma.rider.findUnique({ where: { id: rider3Id } });
      expect(r3!.reservedCount).toBe(0);
    }
  });

  it('handles concurrent rejectOffer() vs expireOffer() race with exactly-once release and 1 retry outbox event', async () => {
    const orderId = await createReadyOrder('disp-reject-vs-expiry');
    await pingRider(rider3Id, rider3Token, 17.493, 78.393);

    const offered = await dispatchOrder({ orderId, attempt: 1, expectedSearchRetry: 0 });
    expect(offered.outcome).toBe('offered');
    if (offered.outcome !== 'offered') return;

    // Position expires_at just ahead so rejectOffer and expireOffer race at the boundary.
    await prisma.dispatchOffer.update({
      where: { id: offered.offerId },
      data: { expiresAt: new Date(Date.now() + 20) },
    });
    await new Promise((r) => setTimeout(r, 25));

    const [rejectResult, expireResult] = await Promise.allSettled([
      rejectOffer(rider3Id, offered.offerId),
      expireOffer(offered.offerId),
    ]);

    const rejectWon = rejectResult.status === 'fulfilled';
    const expireWon = expireResult.status === 'fulfilled' && expireResult.value === true;

    // Exactly one operation must win the transition.
    expect(Number(rejectWon) + Number(expireWon)).toBe(1);

    const [finalOffer, finalRider, retryOutboxRows] = await Promise.all([
      prisma.dispatchOffer.findUnique({ where: { id: offered.offerId } }),
      prisma.rider.findUnique({ where: { id: rider3Id } }),
      prisma.outboxEvent.findMany({
        where: { aggregateId: orderId, eventType: OUTBOX_EVENT_TYPES.DISPATCH_RETRY },
      }),
    ]);

    expect([OfferStatus.REJECTED, OfferStatus.EXPIRED]).toContain(finalOffer!.status);
    expect(finalRider!.reservedCount).toBe(0);
    expect(finalRider!.activeAssignmentsCount).toBe(0);
    expect(retryOutboxRows).toHaveLength(1);
  });
});
