import { UserRole } from '@prisma/client';
import request from 'supertest';
import { createApp } from '../../src/app';
import { signAccessToken } from '../../src/modules/auth/jwt';
import { riderOfferParamsSchema } from '../../src/modules/dispatch/dispatch.schema';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'postgresql://tomato:tomato@localhost:5433/tomato?schema=public';
process.env.REDIS_URL = 'redis://localhost:6379';
process.env.JWT_SECRET = 'test_jwt_secret_for_unit_tests_at_least_32_chars';
process.env.PAYMENT_WEBHOOK_SECRET = 'whsec_aiopen_r2_test';

describe('Dispatch & Rider Offers Unit Tests', () => {
  const app = createApp();
  const rider1Id = '11111111-1111-1111-1111-111111111111';
  const rider2Id = '22222222-2222-2222-2222-222222222222';
  const offerId = '33333333-3333-3333-3333-333333333333';

  const rider1Token = signAccessToken({
    sub: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    email: 'r1@example.com',
    role: UserRole.RIDER,
    riderId: rider1Id,
  });

  const customerToken = signAccessToken({
    sub: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    email: 'c@example.com',
    role: UserRole.CUSTOMER,
    customerId: '44444444-4444-4444-4444-444444444444',
  });

  describe('Zod validation', () => {
    it('accepts valid UUIDs and rejects invalid UUIDs', () => {
      expect(riderOfferParamsSchema.safeParse({ id: rider1Id, offerId }).success).toBe(true);
      expect(riderOfferParamsSchema.safeParse({ id: 'bad', offerId }).success).toBe(false);
      expect(riderOfferParamsSchema.safeParse({ id: rider1Id, offerId: 'bad' }).success).toBe(false);
    });
  });

  describe('HTTP authentication & ownership guards', () => {
    it('returns 401 without token on GET offers, accept, and reject', async () => {
      expect((await request(app).get(`/api/riders/${rider1Id}/offers`)).status).toBe(401);
      expect((await request(app).post(`/api/riders/${rider1Id}/offers/${offerId}/accept`)).status).toBe(401);
      expect((await request(app).post(`/api/riders/${rider1Id}/offers/${offerId}/reject`)).status).toBe(401);
    });

    it('returns 403 when CUSTOMER accesses rider offer endpoints', async () => {
      const getRes = await request(app)
        .get(`/api/riders/${rider1Id}/offers`)
        .set('Authorization', `Bearer ${customerToken}`);
      expect(getRes.status).toBe(403);

      const acceptRes = await request(app)
        .post(`/api/riders/${rider1Id}/offers/${offerId}/accept`)
        .set('Authorization', `Bearer ${customerToken}`);
      expect(acceptRes.status).toBe(403);

      const rejectRes = await request(app)
        .post(`/api/riders/${rider1Id}/offers/${offerId}/reject`)
        .set('Authorization', `Bearer ${customerToken}`);
      expect(rejectRes.status).toBe(403);
    });

    it('returns 403 when RIDER accesses another rider offer endpoints', async () => {
      expect(
        (
          await request(app)
            .get(`/api/riders/${rider2Id}/offers`)
            .set('Authorization', `Bearer ${rider1Token}`)
        ).status
      ).toBe(403);

      expect(
        (
          await request(app)
            .post(`/api/riders/${rider2Id}/offers/${offerId}/accept`)
            .set('Authorization', `Bearer ${rider1Token}`)
        ).status
      ).toBe(403);

      expect(
        (
          await request(app)
            .post(`/api/riders/${rider2Id}/offers/${offerId}/reject`)
            .set('Authorization', `Bearer ${rider1Token}`)
        ).status
      ).toBe(403);
    });
  });
});
