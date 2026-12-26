import { OfferStatus, OrderStatus, OutboxStatus, PaymentStatus, UserRole } from '@prisma/client';
import request from 'supertest';
import { createApp } from '../../src/app';
import { disconnectDatabase, getPrisma } from '../../src/infra/db';
import { flushPendingOutboxEvents, OUTBOX_EVENT_TYPES } from '../../src/infra/outbox';
import { closeQueues, getDispatchQueue } from '../../src/infra/queues';
import { disconnectRedis } from '../../src/infra/redis';
import { signAccessToken } from '../../src/modules/auth/jwt';

process.env.NODE_ENV = 'test';
process.env.ENABLE_EVAL_HOOK = 'true';

describe('Orders Module (PostgreSQL Integration)', () => {
  const app = createApp();
  const prisma = getPrisma();

  let customer1Id: string;
  let customer1Token: string;
  let customer2Id: string;
  let customer2Token: string;
  let restaurant1Id: string;
  let restaurant1Token: string;
  let restaurant2Id: string;
  let restaurant2Token: string;
  let rider1Id: string;
  let rider1Token: string;
  let adminToken: string;

  const userIdsToCleanup: string[] = [];

  beforeAll(async () => {
    const evalRes = await request(app).post('/api/eval/actors').send({
      riders: 1,
      restaurants: 2,
      customers: 2,
      near: { lat: 17.49, lng: 78.39 },
      rider_capacity: 2,
    });
    expect(evalRes.status).toBe(201);

    customer1Id = evalRes.body.customers[0].id;
    customer1Token = evalRes.body.customers[0].token;
    customer2Id = evalRes.body.customers[1].id;
    customer2Token = evalRes.body.customers[1].token;
    restaurant1Id = evalRes.body.restaurants[0].id;
    restaurant1Token = evalRes.body.restaurants[0].token;
    restaurant2Id = evalRes.body.restaurants[1].id;
    restaurant2Token = evalRes.body.restaurants[1].token;
    rider1Id = evalRes.body.riders[0].id;
    rider1Token = evalRes.body.riders[0].token;

    const adminUser = await prisma.user.create({
      data: {
        email: `admin-orders-test-${Date.now()}@tomato.local`,
        passwordHash: 'not-used-in-jwt-test',
        role: UserRole.ADMIN,
      },
    });
    userIdsToCleanup.push(adminUser.id);
    adminToken = signAccessToken({
      sub: adminUser.id,
      email: adminUser.email,
      role: UserRole.ADMIN,
    });

    const [customers, restaurants, riders] = await Promise.all([
      prisma.customer.findMany({ where: { id: { in: [customer1Id, customer2Id] } }, select: { userId: true } }),
      prisma.restaurant.findMany({ where: { id: { in: [restaurant1Id, restaurant2Id] } }, select: { userId: true } }),
      prisma.rider.findMany({ where: { id: { in: [rider1Id] } }, select: { userId: true } }),
    ]);
    userIdsToCleanup.push(
      ...customers.map((c) => c.userId),
      ...restaurants.map((r) => r.userId),
      ...riders.map((r) => r.userId)
    );
  });

  afterAll(async () => {
    try {
      const validCustomerIds = [customer1Id, customer2Id].filter(
        (id): id is string => Boolean(id)
      );
      const testOrders =
        validCustomerIds.length > 0
          ? await prisma.order.findMany({
              where: { customerId: { in: validCustomerIds } },
              select: { id: true },
            })
          : [];
      const orderIds = testOrders.map((o) => o.id);
      if (orderIds.length > 0) {
        await prisma.outboxEvent.deleteMany({
          where: { aggregateId: { in: orderIds } },
        });
        await prisma.payment.deleteMany({
          where: { orderId: { in: orderIds } },
        });
        await prisma.order.deleteMany({
          where: { id: { in: orderIds } },
        });
      }
      await prisma.user.deleteMany({
        where: { id: { in: userIdsToCleanup } },
      });
    } finally {
      await Promise.allSettled([closeQueues(), disconnectRedis(), disconnectDatabase()]);
    }
  });

  it('creates an order with initial PENDING payment and PLACED status history', async () => {
    const res = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customer1Token}`)
      .set('Idempotency-Key', 'order-create-1')
      .send({
        restaurantId: restaurant1Id,
        total: 350.5,
        dropoffLat: 17.5,
        dropoffLng: 78.4,
      });

    expect(res.status).toBe(201);
    expect(res.body.id).toBeDefined();
    expect(res.body.status).toBe(OrderStatus.PLACED);
    expect(res.body.paymentStatus).toBe(PaymentStatus.PENDING);
    expect(res.body.total).toBe(350.5);

    const payment = await prisma.payment.findUnique({ where: { orderId: res.body.id } });
    expect(payment).not.toBeNull();
    expect(payment!.status).toBe(PaymentStatus.PENDING);
    expect(Number(payment!.amount)).toBe(350.5);

    const history = await prisma.orderStatusHistory.findMany({ where: { orderId: res.body.id } });
    expect(history).toHaveLength(1);
    expect(history[0].fromStatus).toBeNull();
    expect(history[0].toStatus).toBe(OrderStatus.PLACED);
  });

  it('returns the original order for same key + same payload and 409 for conflicting payload', async () => {
    const payload = {
      restaurantId: restaurant1Id,
      total: 420,
      dropoffLat: 17.501,
      dropoffLng: 78.401,
    };

    const first = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customer1Token}`)
      .set('Idempotency-Key', 'idem-dup-key')
      .send(payload);
    expect(first.status).toBe(201);

    const repeat = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customer1Token}`)
      .set('Idempotency-Key', 'idem-dup-key')
      .send({ ...payload, total: 420.0 });
    expect(repeat.status).toBe(200);
    expect(repeat.body.id).toBe(first.body.id);

    const conflict = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customer1Token}`)
      .set('Idempotency-Key', 'idem-dup-key')
      .send({ ...payload, total: 999 });
    expect(conflict.status).toBe(409);
    expect(conflict.body.error.code).toBe('IDEMPOTENCY_CONFLICT');

    // Different customer can reuse the exact same Idempotency-Key without collision.
    const otherCustomer = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customer2Token}`)
      .set('Idempotency-Key', 'idem-dup-key')
      .send(payload);
    expect(otherCustomer.status).toBe(201);
    expect(otherCustomer.body.id).not.toBe(first.body.id);
  });

  it('handles concurrent duplicate order creation safely (1 row created)', async () => {
    const payload = {
      restaurantId: restaurant1Id,
      total: 275,
      dropoffLat: 17.495,
      dropoffLng: 78.395,
    };

    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(app)
          .post('/api/orders')
          .set('Authorization', `Bearer ${customer1Token}`)
          .set('Idempotency-Key', 'idem-race-key')
          .send(payload)
      )
    );

    const statuses = responses.map((r) => r.status);
    expect(statuses.filter((s) => s === 201)).toHaveLength(1);
    expect(statuses.filter((s) => s === 200)).toHaveLength(4);

    const uniqueIds = new Set(responses.map((r) => r.body.id));
    expect(uniqueIds.size).toBe(1);
  });

  it('enforces authorization, payment gate, legal transitions, and status history', async () => {
    const createRes = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customer1Token}`)
      .set('Idempotency-Key', 'order-lifecycle-1')
      .send({
        restaurantId: restaurant1Id,
        total: 500,
        dropoffLat: 17.492,
        dropoffLng: 78.392,
      });
    const orderId = createRes.body.id;

    // Unauthorized reads/writes
    const otherCustRead = await request(app)
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${customer2Token}`);
    expect(otherCustRead.status).toBe(403);

    const otherRestAccept = await request(app)
      .post(`/api/orders/${orderId}/status`)
      .set('Authorization', `Bearer ${restaurant2Token}`)
      .send({ status: OrderStatus.ACCEPTED });
    expect(otherRestAccept.status).toBe(403);

    // Payment gate before ACCEPTED
    const acceptBeforePay = await request(app)
      .post(`/api/orders/${orderId}/status`)
      .set('Authorization', `Bearer ${restaurant1Token}`)
      .send({ status: OrderStatus.ACCEPTED });
    expect(acceptBeforePay.status).toBe(409);
    expect(acceptBeforePay.body.error.code).toBe('PAYMENT_REQUIRED');

    // Simulate payment succeeded in DB (Payments module comes in next step)
    await prisma.order.update({
      where: { id: orderId },
      data: { paymentStatus: PaymentStatus.PAID },
    });

    // Illegal jump PLACED -> READY
    const illegalJump = await request(app)
      .post(`/api/orders/${orderId}/status`)
      .set('Authorization', `Bearer ${restaurant1Token}`)
      .send({ status: OrderStatus.READY });
    expect(illegalJump.status).toBe(409);
    expect(illegalJump.body.error.code).toBe('INVALID_STATE_TRANSITION');

    // Legal PLACED -> ACCEPTED -> READY
    const acceptRes = await request(app)
      .post(`/api/orders/${orderId}/status`)
      .set('Authorization', `Bearer ${restaurant1Token}`)
      .send({ status: OrderStatus.ACCEPTED });
    expect(acceptRes.status).toBe(200);
    expect(acceptRes.body.status).toBe(OrderStatus.ACCEPTED);

    const readyRes = await request(app)
      .post(`/api/orders/${orderId}/status`)
      .set('Authorization', `Bearer ${restaurant1Token}`)
      .send({ status: OrderStatus.READY });
    expect(readyRes.status).toBe(200);
    expect(readyRes.body.status).toBe(OrderStatus.READY);
    expect(readyRes.body.dispatchStatus).toBe('SEARCHING');

    // Transactional Outbox: ORDER_READY row committed atomically in PENDING state.
    const pendingOutbox = await prisma.outboxEvent.findMany({
      where: { aggregateId: orderId, eventType: OUTBOX_EVENT_TYPES.ORDER_READY },
    });
    expect(pendingOutbox).toHaveLength(1);
    expect(pendingOutbox[0].status).toBe(OutboxStatus.PENDING);

    // Relay flushes the pending outbox event to BullMQ and marks it PROCESSED.
    const flushResult = await flushPendingOutboxEvents();
    expect(flushResult.processed).toBeGreaterThanOrEqual(1);

    const processedOutbox = await prisma.outboxEvent.findUnique({
      where: { id: pendingOutbox[0].id },
    });
    expect(processedOutbox!.status).toBe(OutboxStatus.PROCESSED);
    expect(processedOutbox!.processedAt).not.toBeNull();

    // Verify BullMQ job was actually enqueued with deterministic ID.
    const job = await getDispatchQueue().getJob(`dispatch-${orderId}-a1-s0`);
    expect(job).not.toBeNull();
    expect(job!.data).toEqual({ orderId, attempt: 1, expectedSearchRetry: 0 });
    await job!.remove();

    // Customer cannot cancel READY
    const custCancelReady = await request(app)
      .post(`/api/orders/${orderId}/status`)
      .set('Authorization', `Bearer ${customer1Token}`)
      .send({ status: OrderStatus.CANCELLED });
    expect(custCancelReady.status).toBe(403);

    // Owner GET returns exact required fields + chronological history
    const getRes = await request(app)
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${customer1Token}`);
    expect(getRes.status).toBe(200);
    expect(getRes.body.id).toBe(orderId);
    expect(getRes.body.status).toBe(OrderStatus.READY);
    expect(getRes.body.total).toBe(500);
    expect(getRes.body.statusHistory.map((h: { toStatus: string }) => h.toStatus)).toEqual([
      OrderStatus.PLACED,
      OrderStatus.ACCEPTED,
      OrderStatus.READY,
    ]);
  });

  it('atomically releases pending offer reservations on cancellation exactly once', async () => {
    const createRes = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customer1Token}`)
      .set('Idempotency-Key', 'order-cancel-release-1')
      .send({
        restaurantId: restaurant1Id,
        total: 310,
        dropoffLat: 17.491,
        dropoffLng: 78.391,
      });
    const orderId = createRes.body.id;

    await prisma.order.update({
      where: { id: orderId },
      data: { paymentStatus: PaymentStatus.PAID, status: OrderStatus.READY },
    });

    // Simulate a pending dispatch offer holding 1 reservation on rider1
    await prisma.rider.update({
      where: { id: rider1Id },
      data: { reservedCount: 1, activeAssignmentsCount: 0 },
    });
    const offer = await prisma.dispatchOffer.create({
      data: {
        orderId,
        riderId: rider1Id,
        attemptNumber: 1,
        status: OfferStatus.PENDING,
        expiresAt: new Date(Date.now() + 30_000),
      },
    });

    const cancelRes = await request(app)
      .post(`/api/orders/${orderId}/status`)
      .set('Authorization', `Bearer ${restaurant1Token}`)
      .send({ status: OrderStatus.CANCELLED, reason: 'Out of stock' });

    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.status).toBe(OrderStatus.CANCELLED);
    expect(cancelRes.body.dispatchStatus).toBe('CANCELLED');

    const [updatedOffer, updatedRider] = await Promise.all([
      prisma.dispatchOffer.findUnique({ where: { id: offer.id } }),
      prisma.rider.findUnique({ where: { id: rider1Id } }),
    ]);
    expect(updatedOffer!.status).toBe(OfferStatus.CANCELLED);
    expect(updatedRider!.reservedCount).toBe(0);
    expect(updatedRider!.activeAssignmentsCount).toBe(0);

    // Repeating cancellation is rejected as terminal state transition
    const repeatCancel = await request(app)
      .post(`/api/orders/${orderId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: OrderStatus.CANCELLED });
    expect(repeatCancel.status).toBe(409);
    expect(repeatCancel.body.error.code).toBe('INVALID_STATE_TRANSITION');
  });

  it('atomically releases active assignment capacity on PICKED_UP -> CANCELLED by ADMIN', async () => {
    const createRes = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customer1Token}`)
      .set('Idempotency-Key', 'order-cancel-assigned-1')
      .send({
        restaurantId: restaurant1Id,
        total: 220,
        dropoffLat: 17.493,
        dropoffLng: 78.393,
      });
    const orderId = createRes.body.id;

    await prisma.order.update({
      where: { id: orderId },
      data: {
        paymentStatus: PaymentStatus.PAID,
        status: OrderStatus.PICKED_UP,
        assignedRiderId: rider1Id,
      },
    });
    await prisma.rider.update({
      where: { id: rider1Id },
      data: { reservedCount: 0, activeAssignmentsCount: 1 },
    });
    const acceptedOffer = await prisma.dispatchOffer.create({
      data: {
        orderId,
        riderId: rider1Id,
        attemptNumber: 1,
        status: OfferStatus.ACCEPTED,
        expiresAt: new Date(Date.now() + 30_000),
      },
    });
    const assignment = await prisma.orderAssignment.create({
      data: {
        orderId,
        riderId: rider1Id,
        offerId: acceptedOffer.id,
        active: true,
      },
    });

    // Rider cannot cancel PICKED_UP
    const riderCancel = await request(app)
      .post(`/api/orders/${orderId}/status`)
      .set('Authorization', `Bearer ${rider1Token}`)
      .send({ status: OrderStatus.CANCELLED });
    expect(riderCancel.status).toBe(403);

    // Admin can cancel PICKED_UP and active assignment capacity is released once
    const adminCancel = await request(app)
      .post(`/api/orders/${orderId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: OrderStatus.CANCELLED, reason: 'Operational override' });
    expect(adminCancel.status).toBe(200);
    expect(adminCancel.body.status).toBe(OrderStatus.CANCELLED);

    const [updatedAssignment, updatedRider] = await Promise.all([
      prisma.orderAssignment.findUnique({ where: { id: assignment.id } }),
      prisma.rider.findUnique({ where: { id: rider1Id } }),
    ]);
    expect(updatedAssignment!.active).toBe(false);
    expect(updatedAssignment!.releasedAt).not.toBeNull();
    expect(updatedRider!.activeAssignmentsCount).toBe(0);
  });

  it('creates no outbox event when the READY status transition fails', async () => {
    const createRes = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customer1Token}`)
      .set('Idempotency-Key', 'order-outbox-rollback-1')
      .send({
        restaurantId: restaurant1Id,
        total: 180,
        dropoffLat: 17.494,
        dropoffLng: 78.394,
      });
    const orderId = createRes.body.id;

    // Illegal PLACED -> READY transition must fail and leave zero outbox events.
    const illegalRes = await request(app)
      .post(`/api/orders/${orderId}/status`)
      .set('Authorization', `Bearer ${restaurant1Token}`)
      .send({ status: OrderStatus.READY });
    expect(illegalRes.status).toBe(409);

    const outboxRows = await prisma.outboxEvent.findMany({
      where: { aggregateId: orderId },
    });
    expect(outboxRows).toHaveLength(0);
  });

  it('retries failed outbox enqueue and avoids duplicate BullMQ jobs on reprocessing', async () => {
    const createRes = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customer1Token}`)
      .set('Idempotency-Key', 'order-outbox-retry-1')
      .send({
        restaurantId: restaurant1Id,
        total: 260,
        dropoffLat: 17.496,
        dropoffLng: 78.396,
      });
    const orderId = createRes.body.id;

    await prisma.order.update({
      where: { id: orderId },
      data: { paymentStatus: PaymentStatus.PAID, status: OrderStatus.ACCEPTED },
    });

    const readyRes = await request(app)
      .post(`/api/orders/${orderId}/status`)
      .set('Authorization', `Bearer ${restaurant1Token}`)
      .send({ status: OrderStatus.READY });
    expect(readyRes.status).toBe(200);

    const outboxRow = await prisma.outboxEvent.findFirst({
      where: { aggregateId: orderId, eventType: OUTBOX_EVENT_TYPES.ORDER_READY },
    });
    expect(outboxRow).not.toBeNull();
    expect(outboxRow!.status).toBe(OutboxStatus.PENDING);

    // 1. Simulate transient Redis/BullMQ enqueue failure.
    const queue = getDispatchQueue();
    const addSpy = jest.spyOn(queue, 'add').mockRejectedValueOnce(new Error('Redis temporarily unavailable'));

    const failedFlush = await flushPendingOutboxEvents();
    expect(failedFlush.retried).toBeGreaterThanOrEqual(1);
    addSpy.mockRestore();

    const afterFailure = await prisma.outboxEvent.findUnique({ where: { id: outboxRow!.id } });
    expect(afterFailure!.status).toBe(OutboxStatus.PENDING);
    expect(afterFailure!.attempts).toBe(1);
    expect(afterFailure!.lastError).toContain('Redis temporarily unavailable');

    // 2. Retry succeeds and marks event PROCESSED.
    const successFlush = await flushPendingOutboxEvents();
    expect(successFlush.processed).toBeGreaterThanOrEqual(1);

    const afterSuccess = await prisma.outboxEvent.findUnique({ where: { id: outboxRow!.id } });
    expect(afterSuccess!.status).toBe(OutboxStatus.PROCESSED);
    expect(afterSuccess!.processedAt).not.toBeNull();
    expect(afterSuccess!.lastError).toBeNull();

    // 3. Reprocessing the same event uses deterministic jobId and creates no duplicate job.
    await prisma.outboxEvent.update({
      where: { id: outboxRow!.id },
      data: { status: OutboxStatus.PENDING, processedAt: null },
    });
    const reprocessFlush = await flushPendingOutboxEvents();
    expect(reprocessFlush.processed).toBeGreaterThanOrEqual(1);

    const matchingJobs = await queue.getJobs(['waiting', 'delayed', 'active', 'paused']);
    const jobsForOrder = matchingJobs.filter((j) => j.data.orderId === orderId);
    expect(jobsForOrder).toHaveLength(1);
    expect(jobsForOrder[0].id).toBe(`dispatch-${orderId}-a1-s0`);

    await jobsForOrder[0].remove();
  });
});
