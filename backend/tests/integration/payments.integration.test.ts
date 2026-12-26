import { OrderStatus, PaymentStatus } from '@prisma/client';
import request from 'supertest';
import { createApp } from '../../src/app';
import { disconnectDatabase, getPrisma } from '../../src/infra/db';
import { closeQueues } from '../../src/infra/queues';
import { disconnectRedis } from '../../src/infra/redis';
import { computeWebhookSignature } from '../../src/modules/payments/payments.signature';

process.env.NODE_ENV = 'test';
process.env.ENABLE_EVAL_HOOK = 'true';

const WEBHOOK_SECRET = process.env.PAYMENT_WEBHOOK_SECRET ?? 'whsec_aiopen_r2_test';

function signRawBody(rawBody: string, timestamp = Math.floor(Date.now() / 1000)): string {
  const sig = computeWebhookSignature(WEBHOOK_SECRET, timestamp, Buffer.from(rawBody, 'utf8'));
  return `t=${timestamp},v1=${sig}`;
}

async function postRawWebhook(
  app: ReturnType<typeof createApp>,
  rawBody: string,
  signature?: string
) {
  const req = request(app)
    .post('/api/payments/webhook')
    .set('Content-Type', 'application/json');
  if (signature !== undefined) {
    req.set('X-Signature', signature);
  }
  return req.send(rawBody);
}

describe('Payments Webhook (PostgreSQL Integration)', () => {
  const app = createApp();
  const prisma = getPrisma();

  let customerId: string;
  let customerToken: string;
  let restaurantId: string;
  let restaurantToken: string;
  const userIdsToCleanup: string[] = [];
  const eventIdsToCleanup: string[] = [];

  beforeAll(async () => {
    const evalRes = await request(app).post('/api/eval/actors').send({
      riders: 0,
      restaurants: 1,
      customers: 1,
      near: { lat: 17.49, lng: 78.39 },
      rider_capacity: 2,
    });
    expect(evalRes.status).toBe(201);

    customerId = evalRes.body.customers[0].id;
    customerToken = evalRes.body.customers[0].token;
    restaurantId = evalRes.body.restaurants[0].id;
    restaurantToken = evalRes.body.restaurants[0].token;

    const [customers, restaurants] = await Promise.all([
      prisma.customer.findMany({ where: { id: customerId }, select: { userId: true } }),
      prisma.restaurant.findMany({ where: { id: restaurantId }, select: { userId: true } }),
    ]);
    userIdsToCleanup.push(...customers.map((c) => c.userId), ...restaurants.map((r) => r.userId));
  });

  afterAll(async () => {
    try {
      if (eventIdsToCleanup.length > 0) {
        await prisma.paymentWebhookEvent.deleteMany({
          where: { eventId: { in: eventIdsToCleanup } },
        });
      }
      await prisma.payment.deleteMany({ where: { order: { customerId } } });
      await prisma.order.deleteMany({ where: { customerId } });
      await prisma.user.deleteMany({ where: { id: { in: userIdsToCleanup } } });
    } finally {
      await Promise.allSettled([closeQueues(), disconnectRedis(), disconnectDatabase()]);
    }
  });

  async function createTestOrder(key: string, total: number): Promise<string> {
    const res = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', key)
      .send({
        restaurantId,
        total,
        dropoffLat: 17.5,
        dropoffLng: 78.4,
      });
    expect(res.status).toBe(201);
    return res.body.id;
  }

  it('rejects missing, invalid, and expired signatures without mutating DB', async () => {
    const orderId = await createTestOrder('pay-sig-test', 100);
    const body = JSON.stringify({
      id: 'evt_sig_bad_1',
      type: 'payment.succeeded',
      data: { order_id: orderId, amount: 100 },
    });

    const missing = await postRawWebhook(app, body);
    expect(missing.status).toBe(401);
    expect(missing.body.error.code).toBe('INVALID_SIGNATURE');

    const invalid = await postRawWebhook(app, body, `t=${Math.floor(Date.now() / 1000)},v1=${'0'.repeat(64)}`);
    expect(invalid.status).toBe(401);

    const expiredTs = Math.floor(Date.now() / 1000) - 600;
    const expired = await postRawWebhook(app, body, signRawBody(body, expiredTs));
    expect(expired.status).toBe(401);

    const order = await prisma.order.findUnique({ where: { id: orderId } });
    expect(order!.paymentStatus).toBe(PaymentStatus.PENDING);
  });

  it('processes valid payment.succeeded, allows ACCEPTED gate, and handles exact replay', async () => {
    const orderId = await createTestOrder('pay-ok-1', 19.99);
    const eventId = `evt_pay_ok_${Date.now()}`;
    eventIdsToCleanup.push(eventId);

    // Unpaid order cannot transition to ACCEPTED.
    const unpaidAccept = await request(app)
      .post(`/api/orders/${orderId}/status`)
      .set('Authorization', `Bearer ${restaurantToken}`)
      .send({ status: OrderStatus.ACCEPTED });
    expect(unpaidAccept.status).toBe(409);
    expect(unpaidAccept.body.error.code).toBe('PAYMENT_REQUIRED');

    // Exact decimal string payload ("19.99") matches Decimal(10,2) precisely.
    const rawBody = JSON.stringify({
      id: eventId,
      type: 'payment.succeeded',
      data: { order_id: orderId, amount: '19.99' },
    });

    const res = await postRawWebhook(app, rawBody, signRawBody(rawBody));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      received: true,
      duplicate: false,
      orderId,
      paymentStatus: PaymentStatus.PAID,
    });

    const [payment, order] = await Promise.all([
      prisma.payment.findUnique({ where: { orderId } }),
      prisma.order.findUnique({ where: { id: orderId } }),
    ]);
    expect(payment!.status).toBe(PaymentStatus.PAID);
    expect(payment!.providerEventId).toBe(eventId);
    expect(payment!.paidAt).not.toBeNull();
    expect(order!.paymentStatus).toBe(PaymentStatus.PAID);

    // Exact replay (same eventId + same raw payload) returns 200 duplicate:true without changing paidAt.
    const replay = await postRawWebhook(app, rawBody, signRawBody(rawBody));
    expect(replay.status).toBe(200);
    expect(replay.body).toEqual({ received: true, duplicate: true });

    const paymentAfterReplay = await prisma.payment.findUnique({ where: { orderId } });
    expect(paymentAfterReplay!.paidAt!.getTime()).toBe(payment!.paidAt!.getTime());

    // Now the restaurant can accept the order.
    const paidAccept = await request(app)
      .post(`/api/orders/${orderId}/status`)
      .set('Authorization', `Bearer ${restaurantToken}`)
      .send({ status: OrderStatus.ACCEPTED });
    expect(paidAccept.status).toBe(200);
    expect(paidAccept.body.status).toBe(OrderStatus.ACCEPTED);
  });

  it('rejects same event ID reused with a different payload (409 IDEMPOTENCY_CONFLICT)', async () => {
    const orderId = await createTestOrder('pay-conflict-1', 250);
    const eventId = `evt_conflict_${Date.now()}`;
    eventIdsToCleanup.push(eventId);

    const body1 = JSON.stringify({
      id: eventId,
      type: 'payment.succeeded',
      data: { order_id: orderId, amount: 250 },
    });
    const ok = await postRawWebhook(app, body1, signRawBody(body1));
    expect(ok.status).toBe(200);

    const body2 = JSON.stringify({
      id: eventId,
      type: 'payment.succeeded',
      data: { order_id: orderId, amount: 999 },
    });
    const conflict = await postRawWebhook(app, body2, signRawBody(body2));
    expect(conflict.status).toBe(409);
    expect(conflict.body.error.code).toBe('IDEMPOTENCY_CONFLICT');
  });

  it('handles concurrent duplicate webhook requests with same payload safely', async () => {
    const orderId = await createTestOrder('pay-race-same', 300);
    const eventId = `evt_race_same_${Date.now()}`;
    eventIdsToCleanup.push(eventId);

    const body = JSON.stringify({
      id: eventId,
      type: 'payment.succeeded',
      data: { order_id: orderId, amount: 300 },
    });

    const responses = await Promise.all(
      Array.from({ length: 5 }, () => postRawWebhook(app, body, signRawBody(body)))
    );

    expect(responses.every((r) => r.status === 200)).toBe(true);
    expect(responses.filter((r) => r.body.duplicate === false)).toHaveLength(1);
    expect(responses.filter((r) => r.body.duplicate === true)).toHaveLength(4);

    const events = await prisma.paymentWebhookEvent.findMany({ where: { eventId } });
    expect(events).toHaveLength(1);
  });

  it('handles concurrent requests using the same event ID with different payloads (1 wins, other gets 409)', async () => {
    const order1 = await createTestOrder('pay-race-diff-1', 150);
    const order2 = await createTestOrder('pay-race-diff-2', 175);
    const eventId = `evt_race_diff_${Date.now()}`;
    eventIdsToCleanup.push(eventId);

    const body1 = JSON.stringify({
      id: eventId,
      type: 'payment.succeeded',
      data: { order_id: order1, amount: 150 },
    });
    const body2 = JSON.stringify({
      id: eventId,
      type: 'payment.succeeded',
      data: { order_id: order2, amount: 175 },
    });

    const [r1, r2] = await Promise.all([
      postRawWebhook(app, body1, signRawBody(body1)),
      postRawWebhook(app, body2, signRawBody(body2)),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([200, 409]);

    const events = await prisma.paymentWebhookEvent.findMany({ where: { eventId } });
    expect(events).toHaveLength(1);
  });

  it('returns duplicate:true without changing paidAt when an already-PAID payment receives a new event ID', async () => {
    const orderId = await createTestOrder('pay-already-paid', 400);
    const event1 = `evt_paid_1_${Date.now()}`;
    const event2 = `evt_paid_2_${Date.now()}`;
    eventIdsToCleanup.push(event1, event2);

    const body1 = JSON.stringify({
      id: event1,
      type: 'payment.succeeded',
      data: { order_id: orderId, amount: 400 },
    });
    const res1 = await postRawWebhook(app, body1, signRawBody(body1));
    expect(res1.status).toBe(200);
    expect(res1.body.duplicate).toBe(false);

    const beforePayment = await prisma.payment.findUnique({ where: { orderId } });

    const body2 = JSON.stringify({
      id: event2,
      type: 'payment.succeeded',
      data: { order_id: orderId, amount: 400 },
    });
    const res2 = await postRawWebhook(app, body2, signRawBody(body2));
    expect(res2.status).toBe(200);
    expect(res2.body.duplicate).toBe(true);

    const afterPayment = await prisma.payment.findUnique({ where: { orderId } });
    expect(afterPayment!.providerEventId).toBe(event1);
    expect(afterPayment!.paidAt!.getTime()).toBe(beforePayment!.paidAt!.getTime());
  });

  it('rejects amount mismatch, decimal mismatch, unknown order, unsupported type, and unexpected payment state cleanly', async () => {
    const orderId = await createTestOrder('pay-errors-1', 100.1);

    // Amount mismatch (off by 0.01)
    const mismatchId = `evt_mismatch_${Date.now()}`;
    const mismatchBody = JSON.stringify({
      id: mismatchId,
      type: 'payment.succeeded',
      data: { order_id: orderId, amount: '100.11' },
    });
    const mismatchRes = await postRawWebhook(app, mismatchBody, signRawBody(mismatchBody));
    expect(mismatchRes.status).toBe(400);
    expect(await prisma.paymentWebhookEvent.findUnique({ where: { eventId: mismatchId } })).toBeNull();

    // Unknown order
    const unknownId = `evt_unknown_${Date.now()}`;
    const unknownBody = JSON.stringify({
      id: unknownId,
      type: 'payment.succeeded',
      data: { order_id: '99999999-9999-9999-9999-999999999999', amount: 100 },
    });
    const unknownRes = await postRawWebhook(app, unknownBody, signRawBody(unknownBody));
    expect(unknownRes.status).toBe(404);
    expect(await prisma.paymentWebhookEvent.findUnique({ where: { eventId: unknownId } })).toBeNull();

    // Unsupported event type
    const unsupportedBody = JSON.stringify({
      id: `evt_unsup_${Date.now()}`,
      type: 'payment.refunded',
      data: { order_id: orderId, amount: 100.1 },
    });
    const unsupportedRes = await postRawWebhook(app, unsupportedBody, signRawBody(unsupportedBody));
    expect(unsupportedRes.status).toBe(400);

    // Unexpected payment state (FAILED) -> 409 INVALID_STATE_TRANSITION and rolled back
    await prisma.payment.update({
      where: { orderId },
      data: { status: PaymentStatus.FAILED },
    });
    const failedStateId = `evt_failed_state_${Date.now()}`;
    const failedStateBody = JSON.stringify({
      id: failedStateId,
      type: 'payment.succeeded',
      data: { order_id: orderId, amount: '100.10' },
    });
    const failedStateRes = await postRawWebhook(app, failedStateBody, signRawBody(failedStateBody));
    expect(failedStateRes.status).toBe(409);
    expect(failedStateRes.body.error.code).toBe('INVALID_STATE_TRANSITION');
    expect(await prisma.paymentWebhookEvent.findUnique({ where: { eventId: failedStateId } })).toBeNull();
  });
});
