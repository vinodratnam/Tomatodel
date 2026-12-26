import request from 'supertest';
import { createApp } from '../../src/app';
import { disconnectDatabase, getPrisma } from '../../src/infra/db';
import { verifyAccessToken } from '../../src/modules/auth/jwt';

process.env.NODE_ENV = 'test';
process.env.ENABLE_EVAL_HOOK = 'true';

describe('POST /api/eval/actors (PostgreSQL Integration)', () => {
  const app = createApp();
  const createdRiderIds: string[] = [];
  const createdRestaurantIds: string[] = [];
  const createdCustomerIds: string[] = [];

  afterAll(async () => {
    const prisma = getPrisma();
    try {
      const userIds: string[] = [];

      if (createdRiderIds.length > 0) {
        const riders = await prisma.rider.findMany({
          where: { id: { in: createdRiderIds } },
          select: { userId: true },
        });
        userIds.push(...riders.map((r) => r.userId));
      }

      if (createdRestaurantIds.length > 0) {
        const restaurants = await prisma.restaurant.findMany({
          where: { id: { in: createdRestaurantIds } },
          select: { userId: true },
        });
        userIds.push(...restaurants.map((r) => r.userId));
      }

      if (createdCustomerIds.length > 0) {
        const customers = await prisma.customer.findMany({
          where: { id: { in: createdCustomerIds } },
          select: { userId: true },
        });
        userIds.push(...customers.map((c) => c.userId));
      }

      if (userIds.length > 0) {
        await prisma.user.deleteMany({ where: { id: { in: userIds } } });
      }
    } finally {
      await disconnectDatabase();
    }
  });

  it('creates riders, restaurants, and customers with exact contract and valid JWTs', async () => {
    const res = await request(app)
      .post('/api/eval/actors')
      .send({
        riders: 3,
        restaurants: 2,
        customers: 2,
        near: { lat: 17.49, lng: 78.39 },
        rider_capacity: 2,
      });

    expect(res.status).toBe(201);
    expect(res.body.riders).toHaveLength(3);
    expect(res.body.restaurants).toHaveLength(2);
    expect(res.body.customers).toHaveLength(2);

    // Exact response field assertions and no leaked secrets/hashes.
    for (const r of res.body.riders) {
      expect(Object.keys(r).sort()).toEqual(['capacity', 'id', 'token']);
      expect(r.capacity).toBe(2);
      const claims = verifyAccessToken(r.token);
      expect(claims.role).toBe('RIDER');
      expect(claims.riderId).toBe(r.id);
      createdRiderIds.push(r.id);
    }

    for (const rest of res.body.restaurants) {
      expect(Object.keys(rest).sort()).toEqual(['id', 'token']);
      const claims = verifyAccessToken(rest.token);
      expect(claims.role).toBe('RESTAURANT');
      expect(claims.restaurantId).toBe(rest.id);
      createdRestaurantIds.push(rest.id);
    }

    for (const cust of res.body.customers) {
      expect(Object.keys(cust).sort()).toEqual(['id', 'token']);
      const claims = verifyAccessToken(cust.token);
      expect(claims.role).toBe('CUSTOMER');
      expect(claims.customerId).toBe(cust.id);
      createdCustomerIds.push(cust.id);
    }

    // Verify token works end-to-end with authenticate middleware + DB lookup.
    const meRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${res.body.riders[0].token}`);

    expect(meRes.status).toBe(200);
    expect(meRes.body.user.role).toBe('RIDER');
    expect(meRes.body.user.rider.id).toBe(res.body.riders[0].id);
    expect(meRes.body.user.rider.capacity).toBe(2);
    expect(meRes.body.user.rider.reservedCount).toBe(0);
    expect(meRes.body.user.rider.activeAssignmentsCount).toBe(0);
    expect(meRes.body.user.passwordHash).toBeUndefined();
  });
});
