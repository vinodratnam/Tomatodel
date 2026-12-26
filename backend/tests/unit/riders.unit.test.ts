import { UserRole } from '@prisma/client';
import request from 'supertest';
import { createApp } from '../../src/app';
import { signAccessToken } from '../../src/modules/auth/jwt';
import { updateRiderLocationSchema } from '../../src/modules/riders/riders.schema';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'postgresql://tomato:tomato@localhost:5433/tomato?schema=public';
process.env.REDIS_URL = 'redis://localhost:6379';
process.env.JWT_SECRET = 'test_jwt_secret_for_unit_tests_at_least_32_chars';
process.env.PAYMENT_WEBHOOK_SECRET = 'whsec_aiopen_r2_test';

describe('Riders & Location Ingestion Unit Tests', () => {
  const app = createApp();
  const rider1Id = '11111111-1111-1111-1111-111111111111';
  const rider2Id = '22222222-2222-2222-2222-222222222222';

  const rider1Token = signAccessToken({
    sub: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    email: 'rider1@example.com',
    role: UserRole.RIDER,
    riderId: rider1Id,
  });

  const customerToken = signAccessToken({
    sub: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    email: 'cust@example.com',
    role: UserRole.CUSTOMER,
    customerId: '33333333-3333-3333-3333-333333333333',
  });

  describe('Zod validation schema', () => {
    it('accepts valid coordinates with and without heading/speed', () => {
      expect(updateRiderLocationSchema.safeParse({ lat: 17.385, lng: 78.486 }).success).toBe(true);
      expect(
        updateRiderLocationSchema.safeParse({ lat: 17.385, lng: 78.486, heading: 90, speed: 25 })
          .success
      ).toBe(true);
    });

    it('rejects invalid lat, lng, heading, and speed', () => {
      expect(updateRiderLocationSchema.safeParse({ lat: 91, lng: 78.486 }).success).toBe(false);
      expect(updateRiderLocationSchema.safeParse({ lat: -91, lng: 78.486 }).success).toBe(false);
      expect(updateRiderLocationSchema.safeParse({ lat: 17.385, lng: 181 }).success).toBe(false);
      expect(
        updateRiderLocationSchema.safeParse({ lat: 17.385, lng: 78.486, heading: -1 }).success
      ).toBe(false);
      expect(
        updateRiderLocationSchema.safeParse({ lat: 17.385, lng: 78.486, heading: 361 }).success
      ).toBe(false);
      expect(
        updateRiderLocationSchema.safeParse({ lat: 17.385, lng: 78.486, speed: -5 }).success
      ).toBe(false);
    });
  });

  describe('HTTP authorization & validation', () => {
    it('returns 401 without token', async () => {
      const res = await request(app)
        .post(`/api/riders/${rider1Id}/location`)
        .send({ lat: 17.385, lng: 78.486 });
      expect(res.status).toBe(401);
    });

    it('returns 403 when CUSTOMER attempts to update rider location', async () => {
      const res = await request(app)
        .post(`/api/riders/${rider1Id}/location`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ lat: 17.385, lng: 78.486 });
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    it('returns 403 when a RIDER attempts to update another rider location', async () => {
      const res = await request(app)
        .post(`/api/riders/${rider2Id}/location`)
        .set('Authorization', `Bearer ${rider1Token}`)
        .send({ lat: 17.385, lng: 78.486 });
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    it('returns 400 VALIDATION_ERROR on invalid payload', async () => {
      const res = await request(app)
        .post(`/api/riders/${rider1Id}/location`)
        .set('Authorization', `Bearer ${rider1Token}`)
        .send({ lat: 120, lng: 78.486, heading: 400 });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });
  });
});
