import { DispatchStatus, OrderStatus, PaymentStatus } from '@prisma/client';
import request from 'supertest';
import { createApp } from '../../src/app';
import { disconnectDatabase, getPrisma } from '../../src/infra/db';
import { closeQueues } from '../../src/infra/queues';
import { disconnectRedis, getRedis, REDIS_KEYS } from '../../src/infra/redis';
import { acceptOffer, dispatchOrder } from '../../src/modules/dispatch/dispatch.service';
import { verifyAccessToken } from '../../src/modules/auth/jwt';

process.env.NODE_ENV = 'test';
process.env.ENABLE_EVAL_HOOK = 'true';

describe('AI Support (PostgreSQL + Redis Integration)', () => {
  const app = createApp();
  const prisma = getPrisma();
  const redis = getRedis();

  let restaurantId: string;
  let customer1Id: string;
  let customer1UserId: string;
  let customer1Token: string;
  let customer2Id: string;
  let customer2UserId: string;
  let customer2Token: string;
  let rider1Id: string;
  let rider1Token: string;
  const userIdsToCleanup: string[] = [];

  beforeAll(async () => {
    const evalRes = await request(app).post('/api/eval/actors').send({
      riders: 1,
      restaurants: 1,
      customers: 2,
      near: { lat: 17.49, lng: 78.39 },
      rider_capacity: 2,
    });
    expect(evalRes.status).toBe(201);

    restaurantId = evalRes.body.restaurants[0].id;
    customer1Id = evalRes.body.customers[0].id;
    customer1Token = evalRes.body.customers[0].token;
    customer1UserId = verifyAccessToken(customer1Token).sub;
    customer2Id = evalRes.body.customers[1].id;
    customer2Token = evalRes.body.customers[1].token;
    customer2UserId = verifyAccessToken(customer2Token).sub;
    rider1Id = evalRes.body.riders[0].id;
    rider1Token = evalRes.body.riders[0].token;

    await prisma.restaurant.update({
      where: { id: restaurantId },
      data: { lat: 17.49, lng: 78.39 },
    });

    const [restaurants, riders] = await Promise.all([
      prisma.restaurant.findMany({ where: { id: restaurantId }, select: { userId: true } }),
      prisma.rider.findMany({ where: { id: rider1Id }, select: { userId: true } }),
    ]);
    userIdsToCleanup.push(
      customer1UserId,
      customer2UserId,
      ...restaurants.map((r) => r.userId),
      ...riders.map((r) => r.userId)
    );
  });

  beforeEach(async () => {
    await redis.del(
      `ratelimit:support:${customer1UserId}`,
      `ratelimit:support:${customer2UserId}`
    );
  });

  afterAll(async () => {
    try {
      const orders = await prisma.order.findMany({
        where: { customerId: { in: [customer1Id, customer2Id] } },
        select: { id: true },
      });
      const orderIds = orders.map((o) => o.id);
      if (orderIds.length > 0) {
        await prisma.outboxEvent.deleteMany({});
        await prisma.orderAssignment.deleteMany({ where: { orderId: { in: orderIds } } });
        await prisma.dispatchOffer.deleteMany({ where: { orderId: { in: orderIds } } });
        await prisma.payment.deleteMany({ where: { orderId: { in: orderIds } } });
        await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
      }
      await redis.del(
        REDIS_KEYS.ridersGeo,
        REDIS_KEYS.riderState(rider1Id),
        REDIS_KEYS.riderActiveOrders(rider1Id),
        REDIS_KEYS.riderLocationBuffer,
        `ratelimit:support:${customer1UserId}`,
        `ratelimit:support:${customer2UserId}`
      );
      await prisma.user.deleteMany({ where: { id: { in: userIdsToCleanup } } });
    } finally {
      await Promise.allSettled([closeQueues(), disconnectRedis(), disconnectDatabase()]);
    }
  });

  async function createOrder(key: string): Promise<string> {
    const res = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customer1Token}`)
      .set('Idempotency-Key', key)
      .send({ restaurantId, total: 250, dropoffLat: 17.5, dropoffLng: 78.4 });
    expect(res.status).toBe(201);
    return res.body.id;
  }

  it('rejects cross-customer support queries with 403 FORBIDDEN', async () => {
    const orderId = await createOrder('sup-authz-1');

    const res = await request(app)
      .post('/api/support/ask')
      .set('Authorization', `Bearer ${customer2Token}`)
      .send({ orderId, question: 'Where is my order?' });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('returns grounded location, ETA, and delay facts for live, cancelled, and delivered orders', async () => {
    const liveOrderId = await createOrder('sup-live-1');
    await prisma.order.update({
      where: { id: liveOrderId },
      data: {
        status: OrderStatus.READY,
        paymentStatus: PaymentStatus.PAID,
        dispatchStatus: DispatchStatus.SEARCHING,
      },
    });
    await request(app)
      .post(`/api/riders/${rider1Id}/location`)
      .set('Authorization', `Bearer ${rider1Token}`)
      .send({ lat: 17.495, lng: 78.395, speed: 24 });

    const offered = await dispatchOrder({ orderId: liveOrderId, attempt: 1, expectedSearchRetry: 0 });
    if (offered.outcome === 'offered') {
      await acceptOffer(rider1Id, offered.offerId);
    }

    const whereRes = await request(app)
      .post('/api/support/ask')
      .set('Authorization', `Bearer ${customer1Token}`)
      .send({ orderId: liveOrderId, question: 'Where is my order?' });

    expect(whereRes.status).toBe(200);
    expect(whereRes.body.grounded_data.order.orderId).toBe(liveOrderId);
    expect(whereRes.body.grounded_data.location.riderOnline).toBe(true);
    expect(whereRes.body.grounded_data.location.etaStatus).toBe('LIVE');
    expect(whereRes.body.answer).toContain('17.49500');

    // Cancelled order -> ORDER_CANCELLED (never ON_TIME).
    const cancelledOrderId = await createOrder('sup-cancel-1');
    await prisma.order.update({
      where: { id: cancelledOrderId },
      data: { status: OrderStatus.CANCELLED, cancelledAt: new Date() },
    });
    const cancelRes = await request(app)
      .post('/api/support/ask')
      .set('Authorization', `Bearer ${customer1Token}`)
      .send({ orderId: cancelledOrderId, question: 'Why is my order late?' });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.delay_classification).toBe('ORDER_CANCELLED');
    expect(cancelRes.body.answer.toLowerCase()).toContain('cancelled');

    // Delivered order -> ORDER_DELIVERED.
    const deliveredOrderId = await createOrder('sup-deliv-1');
    await prisma.order.update({
      where: { id: deliveredOrderId },
      data: {
        status: OrderStatus.DELIVERED,
        paymentStatus: PaymentStatus.PAID,
        deliveredAt: new Date(),
      },
    });
    const delivRes = await request(app)
      .post('/api/support/ask')
      .set('Authorization', `Bearer ${customer1Token}`)
      .send({ orderId: deliveredOrderId, question: 'When will my order arrive?' });
    expect(delivRes.status).toBe(200);
    expect(delivRes.body.delay_classification).toBe('ORDER_DELIVERED');
    expect(delivRes.body.answer.toLowerCase()).toContain('delivered');
  });

  it('enforces atomic Redis Lua rate limit of 10 requests per 60s per user', async () => {
    const orderId = await createOrder('sup-ratelimit-1');

    for (let i = 0; i < 10; i++) {
      const res = await request(app)
        .post('/api/support/ask')
        .set('Authorization', `Bearer ${customer1Token}`)
        .send({ orderId, question: 'Status?' });
      expect(res.status).toBe(200);
    }

    const limited = await request(app)
      .post('/api/support/ask')
      .set('Authorization', `Bearer ${customer1Token}`)
      .send({ orderId, question: 'Status?' });
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('RATE_LIMITED');

    // Confirm Redis rate limit key always has a positive TTL.
    const ttl = await redis.ttl(`ratelimit:support:${customer1UserId}`);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(60);
  });
});
