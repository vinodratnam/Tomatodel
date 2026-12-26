import { PaymentStatus } from '@prisma/client';
import request from 'supertest';
import { createApp } from '../../src/app';
import { disconnectDatabase, getPrisma } from '../../src/infra/db';
import { closeQueues } from '../../src/infra/queues';
import { disconnectRedis } from '../../src/infra/redis';

process.env.NODE_ENV = 'development';
process.env.ENABLE_EVAL_HOOK = 'true';
process.env.ENABLE_DEV_PAYMENT_SIM = 'true';

describe('Customer Experience Extensions (PostgreSQL Integration)', () => {
  const app = createApp();
  const prisma = getPrisma();

  let restaurant1Id: string;
  let restaurant2Id: string;
  let customer1Id: string;
  let customer1Token: string;
  let customer2Id: string;
  let customer2Token: string;
  const userIdsToCleanup: string[] = [];

  beforeAll(async () => {
    const evalRes = await request(app).post('/api/eval/actors').send({
      riders: 0,
      restaurants: 2,
      customers: 2,
      near: { lat: 17.49, lng: 78.39 },
      rider_capacity: 2,
    });
    expect(evalRes.status).toBe(201);

    restaurant1Id = evalRes.body.restaurants[0].id;
    restaurant2Id = evalRes.body.restaurants[1].id;
    customer1Id = evalRes.body.customers[0].id;
    customer1Token = evalRes.body.customers[0].token;
    customer2Id = evalRes.body.customers[1].id;
    customer2Token = evalRes.body.customers[1].token;

    await prisma.menuItem.createMany({
      data: [
        {
          restaurantId: restaurant1Id,
          name: 'Butter Chicken',
          description: 'Rich tomato gravy',
          price: 320.5,
          isAvailable: true,
        },
        {
          restaurantId: restaurant1Id,
          name: 'Seasonal Mango Lassi',
          description: 'Currently unavailable',
          price: 120,
          isAvailable: false,
        },
      ],
    });

    const [customers, restaurants] = await Promise.all([
      prisma.customer.findMany({
        where: { id: { in: [customer1Id, customer2Id] } },
        select: { userId: true },
      }),
      prisma.restaurant.findMany({
        where: { id: { in: [restaurant1Id, restaurant2Id] } },
        select: { userId: true },
      }),
    ]);
    userIdsToCleanup.push(
      ...customers.map((c) => c.userId),
      ...restaurants.map((r) => r.userId)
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
        await prisma.paymentWebhookEvent.deleteMany({
          where: { orderId: { in: orderIds } },
        });
        await prisma.payment.deleteMany({ where: { orderId: { in: orderIds } } });
        await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
      }
      await prisma.menuItem.deleteMany({
        where: { restaurantId: { in: [restaurant1Id, restaurant2Id] } },
      });
      await prisma.user.deleteMany({ where: { id: { in: userIdsToCleanup } } });
    } finally {
      await Promise.allSettled([closeQueues(), disconnectRedis(), disconnectDatabase()]);
    }
  });

  it('lists restaurants with pagination, fetches details, and rejects invalid/missing IDs', async () => {
    const listRes = await request(app).get('/api/restaurants?limit=1&offset=0');
    expect(listRes.status).toBe(200);
    expect(listRes.body.restaurants).toHaveLength(1);
    expect(listRes.body.total).toBeGreaterThanOrEqual(2);
    expect(Object.keys(listRes.body.restaurants[0]).sort()).toEqual([
      'area',
      'coverImageUrl',
      'cuisine',
      'id',
      'lat',
      'lng',
      'logoImageUrl',
      'name',
    ]);

    const detailRes = await request(app).get(`/api/restaurants/${restaurant1Id}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.id).toBe(restaurant1Id);

    expect((await request(app).get('/api/restaurants/not-a-uuid')).status).toBe(400);
    expect((await request(app).get('/api/restaurants/99999999-9999-9999-9999-999999999999')).status).toBe(404);
  });

  it('supports nearby distance sorting, radius filtering, area/cuisine/search filters, and rejects partial coords', async () => {
    await prisma.restaurant.update({
      where: { id: restaurant1Id },
      data: { lat: 17.44, lng: 78.38, area: 'Test HITEC', cuisine: 'Test Biryani' },
    });
    await prisma.restaurant.update({
      where: { id: restaurant2Id },
      data: { lat: 17.36, lng: 78.47, area: 'Test Charminar', cuisine: 'Test Haleem' },
    });

    // Rejects lat without lng
    const partialRes = await request(app).get('/api/restaurants?lat=17.44');
    expect(partialRes.status).toBe(400);

    // Nearby sorted nearest-first with distanceKm
    const nearbyRes = await request(app).get(
      '/api/restaurants?lat=17.44&lng=78.38&radiusKm=2&cuisine=Test%20Biryani'
    );
    expect(nearbyRes.status).toBe(200);
    expect(nearbyRes.body.restaurants).toHaveLength(1);
    expect(nearbyRes.body.restaurants[0].id).toBe(restaurant1Id);
    expect(nearbyRes.body.restaurants[0].distanceKm).toBe(0);

    // Area filter
    const areaRes = await request(app).get('/api/restaurants?area=Test%20Charminar');
    expect(areaRes.status).toBe(200);
    expect(areaRes.body.restaurants).toHaveLength(1);
    expect(areaRes.body.restaurants[0].id).toBe(restaurant2Id);
    expect(areaRes.body.filters.areas).toContain('Test HITEC');
    expect(areaRes.body.filters.cuisines).toContain('Test Haleem');
  });

  it('returns only available menu items for a restaurant', async () => {
    const menuRes = await request(app).get(`/api/restaurants/${restaurant1Id}/menu`);
    expect(menuRes.status).toBe(200);
    expect(menuRes.body.restaurantId).toBe(restaurant1Id);
    expect(menuRes.body.items).toHaveLength(1);
    expect(menuRes.body.items[0].name).toBe('Butter Chicken');
    expect(menuRes.body.items[0].price).toBe(320.5);
    expect(menuRes.body.items[0].isAvailable).toBe(true);
  });

  it('lists customer order history newest-first scoped strictly to owner', async () => {
    const o1 = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customer1Token}`)
      .set('Idempotency-Key', 'hist-1')
      .send({ restaurantId: restaurant1Id, total: 100, dropoffLat: 17.5, dropoffLng: 78.4 });
    const o2 = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customer1Token}`)
      .set('Idempotency-Key', 'hist-2')
      .send({ restaurantId: restaurant1Id, total: 200, dropoffLat: 17.5, dropoffLng: 78.4 });
    await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customer2Token}`)
      .set('Idempotency-Key', 'hist-other')
      .send({ restaurantId: restaurant2Id, total: 300, dropoffLat: 17.5, dropoffLng: 78.4 });

    const c1List = await request(app)
      .get('/api/orders?limit=10&offset=0')
      .set('Authorization', `Bearer ${customer1Token}`);
    expect(c1List.status).toBe(200);
    expect(c1List.body.total).toBe(2);
    expect(c1List.body.orders.map((o: { id: string }) => o.id)).toEqual([o2.body.id, o1.body.id]);

    const c2List = await request(app)
      .get('/api/orders')
      .set('Authorization', `Bearer ${customer2Token}`);
    expect(c2List.status).toBe(200);
    expect(c2List.body.total).toBe(1);
  });

  it('simulates payment via existing webhook service with owner check and idempotency', async () => {
    const orderRes = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customer1Token}`)
      .set('Idempotency-Key', 'dev-pay-1')
      .send({ restaurantId: restaurant1Id, total: 320.5, dropoffLat: 17.5, dropoffLng: 78.4 });
    const orderId = orderRes.body.id;

    // Wrong customer rejected with 403.
    const wrongCust = await request(app)
      .post('/api/payments/dev/pay')
      .set('Authorization', `Bearer ${customer2Token}`)
      .send({ orderId });
    expect(wrongCust.status).toBe(403);

    // Owner succeeds via real HMAC-SHA256 webhook verification + processing.
    const payRes = await request(app)
      .post('/api/payments/dev/pay')
      .set('Authorization', `Bearer ${customer1Token}`)
      .send({ orderId });
    expect(payRes.status).toBe(200);
    expect(payRes.body.received).toBe(true);
    expect(payRes.body.duplicate).toBe(false);
    expect(payRes.body.paymentStatus).toBe(PaymentStatus.PAID);

    // Duplicate call returns duplicate: true idempotently.
    const dupRes = await request(app)
      .post('/api/payments/dev/pay')
      .set('Authorization', `Bearer ${customer1Token}`)
      .send({ orderId });
    expect(dupRes.status).toBe(200);
    expect(dupRes.body.duplicate).toBe(true);

    // Secret never leaked in response.
    expect(JSON.stringify(payRes.body)).not.toContain('whsec_');
  });
});
