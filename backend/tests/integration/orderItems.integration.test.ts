import { OrderStatus, PaymentStatus, Prisma } from '@prisma/client';
import request from 'supertest';
import { createApp } from '../../src/app';
import { disconnectDatabase, getPrisma } from '../../src/infra/db';
import { closeQueues } from '../../src/infra/queues';
import { disconnectRedis } from '../../src/infra/redis';

process.env.NODE_ENV = 'test';
process.env.ENABLE_EVAL_HOOK = 'true';

describe('Order Items & Trusted Pricing (PostgreSQL Integration)', () => {
  const app = createApp();
  const prisma = getPrisma();

  let customerId: string;
  let customerToken: string;
  let restaurant1Id: string;
  let restaurant2Id: string;
  let item1Id: string;
  let item2Id: string;
  let unavailableItemId: string;
  let otherRestaurantItemId: string;

  const userIdsToCleanup: string[] = [];

  beforeAll(async () => {
    const evalRes = await request(app).post('/api/eval/actors').send({
      riders: 0,
      restaurants: 2,
      customers: 1,
      near: { lat: 17.49, lng: 78.39 },
    });
    expect(evalRes.status).toBe(201);

    customerId = evalRes.body.customers[0].id;
    customerToken = evalRes.body.customers[0].token;
    restaurant1Id = evalRes.body.restaurants[0].id;
    restaurant2Id = evalRes.body.restaurants[1].id;

    const [customers, restaurants] = await Promise.all([
      prisma.customer.findMany({ where: { id: { in: [customerId] } }, select: { userId: true } }),
      prisma.restaurant.findMany({ where: { id: { in: [restaurant1Id, restaurant2Id] } }, select: { userId: true } }),
    ]);
    userIdsToCleanup.push(...customers.map((c) => c.userId), ...restaurants.map((r) => r.userId));

    const [item1, item2, unavailable, otherItem] = await Promise.all([
      prisma.menuItem.create({
        data: {
          restaurantId: restaurant1Id,
          name: 'Hyderabadi Biryani',
          description: 'Classic aromatic biryani',
          price: new Prisma.Decimal('199.99'),
          isAvailable: true,
        },
      }),
      prisma.menuItem.create({
        data: {
          restaurantId: restaurant1Id,
          name: 'Mint Chutney',
          price: new Prisma.Decimal('10.01'),
          isAvailable: true,
        },
      }),
      prisma.menuItem.create({
        data: {
          restaurantId: restaurant1Id,
          name: 'Sold Out Dessert',
          price: new Prisma.Decimal('99.00'),
          isAvailable: false,
        },
      }),
      prisma.menuItem.create({
        data: {
          restaurantId: restaurant2Id,
          name: 'Other Restaurant Burger',
          price: new Prisma.Decimal('149.00'),
          isAvailable: true,
        },
      }),
    ]);

    item1Id = item1.id;
    item2Id = item2.id;
    unavailableItemId = unavailable.id;
    otherRestaurantItemId = otherItem.id;
  });

  afterAll(async () => {
    try {
      const testOrders = await prisma.order.findMany({
        where: { customerId },
        select: { id: true },
      });
      const orderIds = testOrders.map((o) => o.id);
      if (orderIds.length > 0) {
        await prisma.outboxEvent.deleteMany({ where: { aggregateId: { in: orderIds } } });
        await prisma.payment.deleteMany({ where: { orderId: { in: orderIds } } });
        await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
      }
      await prisma.menuItem.deleteMany({
        where: { restaurantId: { in: [restaurant1Id, restaurant2Id] } },
      });
      await prisma.user.deleteMany({
        where: { id: { in: userIdsToCleanup } },
      });
    } finally {
      await Promise.allSettled([closeQueues(), disconnectRedis(), disconnectDatabase()]);
    }
  });

  it('creates an order with multiple items, exact Decimal total, matching Payment, and snapshots', async () => {
    // 199.99 * 2 + 10.01 * 3 = 399.98 + 30.03 = 430.01
    const res = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', 'items-multi-1')
      .send({
        restaurantId: restaurant1Id,
        items: [
          { menuItemId: item1Id, quantity: 2 },
          { menuItemId: item2Id, quantity: 3 },
        ],
        dropoffLat: 17.5,
        dropoffLng: 78.4,
      });

    expect(res.status).toBe(201);
    expect(res.body.status).toBe(OrderStatus.PLACED);
    expect(res.body.paymentStatus).toBe(PaymentStatus.PENDING);
    expect(res.body.total).toBe(430.01);
    expect(res.body.items).toHaveLength(2);

    const biryani = res.body.items.find((i: { menuItemId: string }) => i.menuItemId === item1Id);
    expect(biryani).toMatchObject({
      menuItemId: item1Id,
      itemName: 'Hyderabadi Biryani',
      unitPrice: 199.99,
      quantity: 2,
      lineTotal: 399.98,
    });

    const chutney = res.body.items.find((i: { menuItemId: string }) => i.menuItemId === item2Id);
    expect(chutney).toMatchObject({
      menuItemId: item2Id,
      itemName: 'Mint Chutney',
      unitPrice: 10.01,
      quantity: 3,
      lineTotal: 30.03,
    });

    const payment = await prisma.payment.findUnique({ where: { orderId: res.body.id } });
    expect(payment?.amount.toFixed(2)).toBe('430.01');
  });

  it('returns 404 when a menu item does not exist', async () => {
    const res = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', 'items-missing-1')
      .send({
        restaurantId: restaurant1Id,
        items: [{ menuItemId: '99999999-9999-4999-8999-999999999999', quantity: 1 }],
        dropoffLat: 17.5,
        dropoffLng: 78.4,
      });

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('returns 400 when a menu item belongs to another restaurant', async () => {
    const res = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', 'items-other-rest-1')
      .send({
        restaurantId: restaurant1Id,
        items: [{ menuItemId: otherRestaurantItemId, quantity: 1 }],
        dropoffLat: 17.5,
        dropoffLng: 78.4,
      });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('returns 409 when a menu item is unavailable', async () => {
    const res = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', 'items-unavail-1')
      .send({
        restaurantId: restaurant1Id,
        items: [{ menuItemId: unavailableItemId, quantity: 1 }],
        dropoffLat: 17.5,
        dropoffLng: 78.4,
      });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFLICT');
  });

  it('returns 400 for invalid quantity and for aggregated duplicate entries exceeding 50', async () => {
    const badQtyRes = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', 'items-bad-qty-1')
      .send({
        restaurantId: restaurant1Id,
        items: [{ menuItemId: item1Id, quantity: 0 }],
        dropoffLat: 17.5,
        dropoffLng: 78.4,
      });
    expect(badQtyRes.status).toBe(400);

    const aggExceedRes = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', 'items-agg-qty-1')
      .send({
        restaurantId: restaurant1Id,
        items: [
          { menuItemId: item1Id, quantity: 30 },
          { menuItemId: item1Id, quantity: 21 },
        ],
        dropoffLat: 17.5,
        dropoffLng: 78.4,
      });
    expect(aggExceedRes.status).toBe(400);
    expect(aggExceedRes.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects a manipulated client-supplied total when items are provided', async () => {
    const res = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', 'items-manipulated-total-1')
      .send({
        restaurantId: restaurant1Id,
        items: [{ menuItemId: item1Id, quantity: 2 }],
        total: 1.0,
        dropoffLat: 17.5,
        dropoffLng: 78.4,
      });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('preserves immutable order_items snapshots when the menu item name and price change', async () => {
    const createRes = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', 'items-snapshot-1')
      .send({
        restaurantId: restaurant1Id,
        items: [{ menuItemId: item1Id, quantity: 1 }],
        dropoffLat: 17.5,
        dropoffLng: 78.4,
      });
    expect(createRes.status).toBe(201);
    const orderId = createRes.body.id;

    // Update menu item name and price
    await prisma.menuItem.update({
      where: { id: item1Id },
      data: { name: 'Renamed Biryani Deluxe', price: new Prisma.Decimal('349.00') },
    });

    const getRes = await request(app)
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${customerToken}`);

    expect(getRes.status).toBe(200);
    expect(getRes.body.total).toBe(199.99);
    expect(getRes.body.items).toHaveLength(1);
    expect(getRes.body.items[0]).toMatchObject({
      menuItemId: item1Id,
      itemName: 'Hyderabadi Biryani',
      unitPrice: 199.99,
      quantity: 1,
      lineTotal: 199.99,
    });

    // Restore original menu item price/name for clarity
    await prisma.menuItem.update({
      where: { id: item1Id },
      data: { name: 'Hyderabadi Biryani', price: new Prisma.Decimal('199.99') },
    });
  });

  it('replays idempotent item-aware requests with 200 and conflicts with 409 on payload mismatch', async () => {
    const first = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', 'items-idem-1')
      .send({
        restaurantId: restaurant1Id,
        items: [{ menuItemId: item2Id, quantity: 2 }],
        dropoffLat: 17.5,
        dropoffLng: 78.4,
      });
    expect(first.status).toBe(201);

    const replay = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', 'items-idem-1')
      .send({
        restaurantId: restaurant1Id,
        items: [{ menuItemId: item2Id, quantity: 2 }],
        dropoffLat: 17.5,
        dropoffLng: 78.4,
      });
    expect(replay.status).toBe(200);
    expect(replay.body.id).toBe(first.body.id);
    expect(replay.body.items).toHaveLength(1);
    expect(replay.body.items[0].quantity).toBe(2);

    const conflict = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', 'items-idem-1')
      .send({
        restaurantId: restaurant1Id,
        items: [{ menuItemId: item2Id, quantity: 3 }],
        dropoffLat: 17.5,
        dropoffLng: 78.4,
      });
    expect(conflict.status).toBe(409);
    expect(conflict.body.error.code).toBe('IDEMPOTENCY_CONFLICT');
  });

  it('handles concurrent duplicate item-aware requests safely with a single persisted order', async () => {
    const payload = {
      restaurantId: restaurant1Id,
      items: [{ menuItemId: item1Id, quantity: 1 }],
      dropoffLat: 17.5,
      dropoffLng: 78.4,
    };

    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(app)
          .post('/api/orders')
          .set('Authorization', `Bearer ${customerToken}`)
          .set('Idempotency-Key', 'items-concurrent-1')
          .send(payload)
      )
    );

    const ids = new Set(responses.map((r) => r.body.id));
    expect(ids.size).toBe(1);
    expect(responses.every((r) => r.status === 200 || r.status === 201)).toBe(true);

    const count = await prisma.order.count({
      where: { customerId, idempotencyKey: 'items-concurrent-1' },
    });
    expect(count).toBe(1);
  });

  it('preserves legacy order creation without items', async () => {
    const res = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', 'items-legacy-1')
      .send({
        restaurantId: restaurant1Id,
        total: 250.5,
        dropoffLat: 17.5,
        dropoffLng: 78.4,
      });

    expect(res.status).toBe(201);
    expect(res.body.total).toBe(250.5);
    expect(res.body.items).toEqual([]);
  });
});
