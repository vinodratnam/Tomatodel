import { OrderStatus, Prisma } from '@prisma/client';
import request from 'supertest';
import { createApp } from '../../src/app';
import { disconnectDatabase, getPrisma } from '../../src/infra/db';
import { closeQueues } from '../../src/infra/queues';
import { disconnectRedis } from '../../src/infra/redis';

process.env.NODE_ENV = 'test';
process.env.ENABLE_EVAL_HOOK = 'true';

describe('Phase 9A-BE: Restaurant Orders & Menu Management (PostgreSQL Integration)', () => {
  const app = createApp();
  const prisma = getPrisma();

  let customerToken: string;
  let customerId: string;
  let restAId: string;
  let restAToken: string;
  let restBId: string;
  let restBToken: string;

  const userIdsToCleanup: string[] = [];

  beforeAll(async () => {
    const evalRes = await request(app).post('/api/eval/actors').send({
      riders: 0,
      restaurants: 2,
      customers: 1,
      near: { lat: 17.44, lng: 78.39 },
    });
    expect(evalRes.status).toBe(201);

    customerId = evalRes.body.customers[0].id;
    customerToken = evalRes.body.customers[0].token;
    restAId = evalRes.body.restaurants[0].id;
    restAToken = evalRes.body.restaurants[0].token;
    restBId = evalRes.body.restaurants[1].id;
    restBToken = evalRes.body.restaurants[1].token;

    const [customers, restaurants] = await Promise.all([
      prisma.customer.findMany({ where: { id: { in: [customerId] } }, select: { userId: true } }),
      prisma.restaurant.findMany({ where: { id: { in: [restAId, restBId] } }, select: { userId: true } }),
    ]);
    userIdsToCleanup.push(...customers.map((c) => c.userId), ...restaurants.map((r) => r.userId));
  });

  afterAll(async () => {
    try {
      const orders = await prisma.order.findMany({
        where: { customerId },
        select: { id: true },
      });
      const orderIds = orders.map((o) => o.id);
      if (orderIds.length > 0) {
        await prisma.outboxEvent.deleteMany({ where: { aggregateId: { in: orderIds } } });
        await prisma.payment.deleteMany({ where: { orderId: { in: orderIds } } });
        await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
      }
      await prisma.menuItem.deleteMany({ where: { restaurantId: { in: [restAId, restBId] } } });
      await prisma.user.deleteMany({ where: { id: { in: userIdsToCleanup } } });
    } finally {
      await Promise.allSettled([closeQueues(), disconnectRedis(), disconnectDatabase()]);
    }
  });

  it('creates, updates, lists (incl. unavailable), and soft-deletes menu items while isolating restaurants', async () => {
    // 1. Restaurant A creates an item
    const createRes = await request(app)
      .post('/api/restaurants/me/menu')
      .set('Authorization', `Bearer ${restAToken}`)
      .send({
        name: 'Special Dum Biryani',
        description: 'Aromatic spiced basmati rice',
        price: 299.5,
        imageUrl: '/images/biryani-cover.jpg',
        isAvailable: true,
      });
    expect(createRes.status).toBe(201);
    const itemId = createRes.body.id;
    expect(createRes.body.restaurantId).toBe(restAId);
    expect(createRes.body.price).toBe(299.5);
    expect(createRes.body.isAvailable).toBe(true);

    // 2. Customer creates an order with this item to verify snapshot immutability
    const orderRes = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', 'p9a-be-order-1')
      .send({
        restaurantId: restAId,
        items: [{ menuItemId: itemId, quantity: 2 }],
        dropoffLat: 17.45,
        dropoffLng: 78.4,
      });
    expect(orderRes.status).toBe(201);
    const orderId = orderRes.body.id;
    expect(orderRes.body.total).toBe(599);

    // 3. Restaurant B CANNOT modify or delete Restaurant A's item
    const crossPatch = await request(app)
      .patch(`/api/restaurants/me/menu/${itemId}`)
      .set('Authorization', `Bearer ${restBToken}`)
      .send({ price: 10 });
    expect(crossPatch.status).toBe(403);

    const crossDelete = await request(app)
      .delete(`/api/restaurants/me/menu/${itemId}`)
      .set('Authorization', `Bearer ${restBToken}`);
    expect(crossDelete.status).toBe(403);

    // 4. Customer CANNOT access restaurant-owned menu CRUD endpoints
    const custCreate = await request(app)
      .post('/api/restaurants/me/menu')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ name: 'Hack', price: 10 });
    expect(custCreate.status).toBe(403);

    // 5. Restaurant A updates name, price & keeps available
    const patchRes = await request(app)
      .patch(`/api/restaurants/me/menu/${itemId}`)
      .set('Authorization', `Bearer ${restAToken}`)
      .send({ name: 'Royal Dum Biryani', price: 349.0 });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.name).toBe('Royal Dum Biryani');
    expect(patchRes.body.price).toBe(349);

    // 6. Soft-delete (deactivate) item via DELETE
    const delRes = await request(app)
      .delete(`/api/restaurants/me/menu/${itemId}`)
      .set('Authorization', `Bearer ${restAToken}`);
    expect(delRes.status).toBe(200);
    expect(delRes.body.deactivated).toBe(true);
    expect(delRes.body.item.isAvailable).toBe(false);

    // 7. Owning restaurant still sees the unavailable item in /me/menu
    const ownMenuRes = await request(app)
      .get('/api/restaurants/me/menu')
      .set('Authorization', `Bearer ${restAToken}`);
    expect(ownMenuRes.status).toBe(200);
    expect(ownMenuRes.body.items.some((i: { id: string; isAvailable: boolean }) => i.id === itemId && !i.isAvailable)).toBe(true);

    // 8. Public customer menu hides unavailable item
    const publicMenuRes = await request(app).get(`/api/restaurants/${restAId}/menu`);
    expect(publicMenuRes.status).toBe(200);
    expect(publicMenuRes.body.items.some((i: { id: string }) => i.id === itemId)).toBe(false);

    // 9. Historical order snapshot remains completely unchanged!
    const getOrderRes = await request(app)
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${restAToken}`);
    expect(getOrderRes.status).toBe(200);
    expect(getOrderRes.body.total).toBe(599);
    expect(getOrderRes.body.items[0]).toMatchObject({
      menuItemId: itemId,
      itemName: 'Special Dum Biryani',
      unitPrice: 299.5,
      quantity: 2,
      lineTotal: 599,
    });
  });

  it('scopes GET /api/orders strictly to owning restaurant with pagination and status filtering', async () => {
    // Create an order for Restaurant B
    const bItem = await prisma.menuItem.create({
      data: {
        restaurantId: restBId,
        name: 'B Item',
        price: new Prisma.Decimal('150.00'),
        isAvailable: true,
      },
    });
    await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', 'p9a-be-order-b1')
      .send({
        restaurantId: restBId,
        items: [{ menuItemId: bItem.id, quantity: 1 }],
        dropoffLat: 17.45,
        dropoffLng: 78.4,
      });

    // Restaurant A lists its orders -> sees only Restaurant A orders (none from B)
    const restAOrders = await request(app)
      .get('/api/orders?limit=10&offset=0')
      .set('Authorization', `Bearer ${restAToken}`);
    expect(restAOrders.status).toBe(200);
    expect(restAOrders.body.orders.length).toBeGreaterThanOrEqual(1);
    expect(restAOrders.body.orders.every((o: { restaurantId: string }) => o.restaurantId === restAId)).toBe(true);
    expect(restAOrders.body.orders[0].items).toBeDefined();
    expect(restAOrders.body.orders[0].statusHistory).toBeDefined();

    // Status filter: PLACED returns matches; DELIVERED returns 0
    const placedRes = await request(app)
      .get(`/api/orders?status=${OrderStatus.PLACED}`)
      .set('Authorization', `Bearer ${restAToken}`);
    expect(placedRes.status).toBe(200);
    expect(placedRes.body.orders.every((o: { status: string }) => o.status === OrderStatus.PLACED)).toBe(true);

    const deliveredRes = await request(app)
      .get(`/api/orders?status=${OrderStatus.DELIVERED}`)
      .set('Authorization', `Bearer ${restAToken}`);
    expect(deliveredRes.status).toBe(200);
    expect(deliveredRes.body.total).toBe(0);

    // Restaurant B sees only Restaurant B orders (1)
    const restBOrders = await request(app)
      .get('/api/orders')
      .set('Authorization', `Bearer ${restBToken}`);
    expect(restBOrders.status).toBe(200);
    expect(restBOrders.body.total).toBe(1);
    expect(restBOrders.body.orders[0].restaurantId).toBe(restBId);
  });
});
