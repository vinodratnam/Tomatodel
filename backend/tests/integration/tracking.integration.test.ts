import http from 'http';
import { AddressInfo } from 'net';
import { DispatchStatus, OrderStatus, PaymentStatus } from '@prisma/client';
import request from 'supertest';
import { createApp } from '../../src/app';
import { disconnectDatabase, getPrisma } from '../../src/infra/db';
import { publishTrackingEvent } from '../../src/infra/events';
import { flushPendingOutboxEvents, OUTBOX_EVENT_TYPES } from '../../src/infra/outbox';
import { closeQueues } from '../../src/infra/queues';
import { disconnectRedis, getRedis, REDIS_KEYS } from '../../src/infra/redis';
import { acceptOffer, dispatchOrder } from '../../src/modules/dispatch/dispatch.service';
import { closeTrackingBroker } from '../../src/modules/tracking/tracking.broker';
import * as trackingService from '../../src/modules/tracking/tracking.service';
import { reconcileActiveOrderSets } from '../../src/modules/tracking/tracking.service';

process.env.NODE_ENV = 'test';
process.env.ENABLE_EVAL_HOOK = 'true';

interface ParsedSseEvent {
  id?: string;
  event?: string;
  data?: Record<string, unknown>;
}

function openSseStream(
  baseUrl: string,
  path: string,
  token: string
): {
  events: ParsedSseEvent[];
  waitForEvent: (predicate: (e: ParsedSseEvent) => boolean, timeoutMs?: number) => Promise<ParsedSseEvent>;
  close: () => void;
} {
  const events: ParsedSseEvent[] = [];
  const waiters: Array<{ predicate: (e: ParsedSseEvent) => boolean; resolve: (e: ParsedSseEvent) => void }> = [];
  let buffer = '';

  const req = http.request(`${baseUrl}${path}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
  });

  req.on('response', (res) => {
    res.setEncoding('utf8');
    res.on('data', (chunk: string) => {
      buffer += chunk;
      const blocks = buffer.split('\n\n');
      buffer = blocks.pop() ?? '';

      for (const block of blocks) {
        if (!block.trim() || block.startsWith(':')) continue;
        const evt: ParsedSseEvent = {};
        for (const line of block.split('\n')) {
          if (line.startsWith('id:')) evt.id = line.slice(3).trim();
          else if (line.startsWith('event:')) evt.event = line.slice(6).trim();
          else if (line.startsWith('data:')) {
            evt.data = JSON.parse(line.slice(5).trim()) as Record<string, unknown>;
          }
        }
        events.push(evt);
        for (let i = waiters.length - 1; i >= 0; i--) {
          if (waiters[i].predicate(evt)) {
            waiters[i].resolve(evt);
            waiters.splice(i, 1);
          }
        }
      }
    });
  });

  req.on('error', () => {
    // Expected on deliberate client close.
  });
  req.end();

  return {
    events,
    waitForEvent: (predicate, timeoutMs = 4000) => {
      const existing = events.find(predicate);
      if (existing) return Promise.resolve(existing);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Timed out waiting for SSE event')), timeoutMs);
        waiters.push({
          predicate,
          resolve: (e) => {
            clearTimeout(timer);
            resolve(e);
          },
        });
      });
    },
    close: () => {
      req.destroy();
    },
  };
}

describe('Realtime Tracking SSE & ETA (PostgreSQL + Redis Integration)', () => {
  const app = createApp();
  const prisma = getPrisma();
  const redis = getRedis();

  let server: http.Server;
  let baseUrl: string;
  let restaurantId: string;
  let customer1Id: string;
  let customer1Token: string;
  let customer2Id: string;
  let customer2Token: string;
  let rider1Id: string;
  let rider1Token: string;
  const userIdsToCleanup: string[] = [];

  beforeAll(async () => {
    server = app.listen(0);
    await new Promise<void>((resolve) => server.once('listening', () => resolve()));
    const { port } = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;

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
    customer2Id = evalRes.body.customers[1].id;
    customer2Token = evalRes.body.customers[1].token;
    rider1Id = evalRes.body.riders[0].id;
    rider1Token = evalRes.body.riders[0].token;

    await prisma.restaurant.update({
      where: { id: restaurantId },
      data: { lat: 17.49, lng: 78.39 },
    });

    const [customers, restaurants, riders] = await Promise.all([
      prisma.customer.findMany({ where: { id: { in: [customer1Id, customer2Id] } }, select: { userId: true } }),
      prisma.restaurant.findMany({ where: { id: restaurantId }, select: { userId: true } }),
      prisma.rider.findMany({ where: { id: rider1Id }, select: { userId: true } }),
    ]);
    userIdsToCleanup.push(
      ...customers.map((c) => c.userId),
      ...restaurants.map((r) => r.userId),
      ...riders.map((r) => r.userId)
    );
  });

  afterAll(async () => {
    try {
      await closeTrackingBroker();
      await new Promise<void>((resolve) => server.close(() => resolve()));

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
        REDIS_KEYS.riderLocationBuffer
      );
      await prisma.user.deleteMany({ where: { id: { in: userIdsToCleanup } } });
    } finally {
      await Promise.allSettled([closeQueues(), disconnectRedis(), disconnectDatabase()]);
    }
  });

  async function createAssignedOrder(
    customerToken: string,
    key: string,
    dropoffLat: number,
    dropoffLng: number
  ): Promise<string> {
    const res = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', key)
      .send({ restaurantId, total: 300, dropoffLat, dropoffLng });
    expect(res.status).toBe(201);
    const orderId = res.body.id;

    await prisma.order.update({
      where: { id: orderId },
      data: {
        status: OrderStatus.READY,
        paymentStatus: PaymentStatus.PAID,
        dispatchStatus: DispatchStatus.SEARCHING,
      },
    });

    await request(app)
      .post(`/api/riders/${rider1Id}/location`)
      .set('Authorization', `Bearer ${rider1Token}`)
      .send({ lat: 17.49, lng: 78.39, speed: 20 });

    const offered = await dispatchOrder({ orderId, attempt: 1, expectedSearchRetry: 0 });
    expect(offered.outcome).toBe('offered');
    if (offered.outcome === 'offered') {
      await acceptOffer(rider1Id, offered.offerId);
    }
    return orderId;
  }

  it('rejects unauthorized tracking subscriptions with 403 FORBIDDEN', async () => {
    const res = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customer1Token}`)
      .set('Idempotency-Key', 'track-authz-1')
      .send({ restaurantId, total: 100, dropoffLat: 17.5, dropoffLng: 78.4 });
    const orderId = res.body.id;

    const otherCustomer = await request(app)
      .get(`/api/orders/${orderId}/track`)
      .set('Authorization', `Bearer ${customer2Token}`);
    expect(otherCustomer.status).toBe(403);

    const riderAttempt = await request(app)
      .get(`/api/orders/${orderId}/track`)
      .set('Authorization', `Bearer ${rider1Token}`);
    expect(riderAttempt.status).toBe(403);
  });

  it('streams isolated realtime location & distinct ETA to two customers sharing one rider, and handles stale/reconnect', async () => {
    // Customer 1 dropoff is close (~1.5km); Customer 2 dropoff is far (~5km).
    const order1 = await createAssignedOrder(customer1Token, 'track-o1', 17.50, 78.40);
    const order2 = await createAssignedOrder(customer2Token, 'track-o2', 17.53, 78.43);

    // Verify TRACKING_ORDER_ACTIVATED outbox events were persisted during acceptance.
    const activatedEvents = await prisma.outboxEvent.findMany({
      where: {
        aggregateId: { in: [order1, order2] },
        eventType: OUTBOX_EVENT_TYPES.TRACKING_ORDER_ACTIVATED,
      },
    });
    expect(activatedEvents).toHaveLength(2);

    // Flush outbox -> activates Redis Set membership & publishes durable status events.
    await flushPendingOutboxEvents();
    const members = await redis.smembers(REDIS_KEYS.riderActiveOrders(rider1Id));
    expect(members.sort()).toEqual([order1, order2].sort());

    // Open two concurrent SSE streams.
    const stream1 = openSseStream(baseUrl, `/api/orders/${order1}/track`, customer1Token);
    const stream2 = openSseStream(baseUrl, `/api/orders/${order2}/track`, customer2Token);

    try {
      const snap1 = await stream1.waitForEvent((e) => e.event === 'snapshot');
      const snap2 = await stream2.waitForEvent((e) => e.event === 'snapshot');
      expect((snap1.data?.data as { orderId: string }).orderId).toBe(order1);
      expect((snap2.data?.data as { orderId: string }).orderId).toBe(order2);

      // Rider pings new coordinates -> both streams receive their OWN order event with DISTINCT ETAs.
      await request(app)
        .post(`/api/riders/${rider1Id}/location`)
        .set('Authorization', `Bearer ${rider1Token}`)
        .send({ lat: 17.495, lng: 78.395, heading: 45, speed: 24 });

      const loc1 = await stream1.waitForEvent((e) => e.event === 'location');
      const loc2 = await stream2.waitForEvent((e) => e.event === 'location');

      const d1 = loc1.data!.data as { etaSeconds: number };
      const d2 = loc2.data!.data as { etaSeconds: number };
      expect(loc1.data!.orderId).toBe(order1);
      expect(loc2.data!.orderId).toBe(order2);
      expect(d2.etaSeconds).toBeGreaterThan(d1.etaSeconds);

      // Verify global Redis INCR event IDs are strictly positive numeric and unique.
      const evA = await publishTrackingEvent({
        type: 'status',
        orderId: order1,
        timestamp: new Date().toISOString(),
        data: { status: 'READY' },
      });
      const evB = await publishTrackingEvent({
        type: 'status',
        orderId: order2,
        timestamp: new Date().toISOString(),
        data: { status: 'READY' },
      });
      expect(Number(evB.id)).toBeGreaterThan(Number(evA.id));

      // Verify strict cross-order isolation.
      expect(stream1.events.every((e) => e.data?.orderId === order1)).toBe(true);
      expect(stream2.events.every((e) => e.data?.orderId === order2)).toBe(true);
    } finally {
      stream1.close();
      stream2.close();
    }

    // Redis restart recovery: wipe active_orders set, run reconcileActiveOrderSets(), confirm restored.
    await redis.del(REDIS_KEYS.riderActiveOrders(rider1Id));
    expect(await redis.smembers(REDIS_KEYS.riderActiveOrders(rider1Id))).toHaveLength(0);
    await reconcileActiveOrderSets();
    expect((await redis.smembers(REDIS_KEYS.riderActiveOrders(rider1Id))).sort()).toEqual(
      [order1, order2].sort()
    );

    // Stale rider location -> snapshot reports rider: null and UNAVAILABLE_STALE_RIDER.
    await redis.del(REDIS_KEYS.riderState(rider1Id));
    const reconnectStream = openSseStream(baseUrl, `/api/orders/${order1}/track`, customer1Token);
    try {
      const snap = await reconnectStream.waitForEvent((e) => e.event === 'snapshot');
      const payload = snap.data!.data as { rider: unknown; etaSeconds: unknown; etaStatus: string };
      expect(payload.rider).toBeNull();
      expect(payload.etaSeconds).toBeNull();
      expect(payload.etaStatus).toBe('UNAVAILABLE_STALE_RIDER');
    } finally {
      reconnectStream.close();
    }
  });

  it('buffers and delivers Pub/Sub events arriving while snapshot is being fetched (no initial race loss)', async () => {
    const createRes = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customer1Token}`)
      .set('Idempotency-Key', 'track-race-snap')
      .send({ restaurantId, total: 200, dropoffLat: 17.51, dropoffLng: 78.41 });
    expect(createRes.status).toBe(201);
    const orderId = createRes.body.id;
    const originalBuild = trackingService.buildOrderTrackingSnapshot;

    const spy = jest
      .spyOn(trackingService, 'buildOrderTrackingSnapshot')
      .mockImplementationOnce(async (auth, id) => {
        // Compute snapshot seq before the concurrent event arrives.
        const snapshot = await originalBuild(auth, id);
        // Simulate an event arriving AFTER subscribe and BEFORE snapshot is flushed.
        await publishTrackingEvent({
          type: 'status',
          orderId: id,
          timestamp: new Date().toISOString(),
          data: { status: OrderStatus.PICKED_UP, marker: 'mid-snapshot' },
        });
        // Small pause ensures Redis delivers the Pub/Sub message into the buffer before snapshotSent.
        await new Promise((r) => setTimeout(r, 80));
        return snapshot;
      });

    const stream = openSseStream(baseUrl, `/api/orders/${orderId}/track`, customer1Token);
    try {
      const snap = await stream.waitForEvent((e) => e.event === 'snapshot');
      const midEvt = await stream.waitForEvent(
        (e) => e.event === 'status' && (e.data?.data as { marker?: string })?.marker === 'mid-snapshot'
      );

      expect(snap.event).toBe('snapshot');
      expect(midEvt.event).toBe('status');
      // Snapshot MUST arrive before the buffered event.
      expect(stream.events.indexOf(snap)).toBeLessThan(stream.events.indexOf(midEvt));
    } finally {
      spy.mockRestore();
      stream.close();
    }
  });
});
