import request from 'supertest';
import {
  listRestaurantsQuerySchema,
  restaurantIdParamsSchema,
} from '../../src/modules/restaurants/restaurants.schema';

describe('Restaurants & Dev Payments Unit Tests', () => {
  describe('Zod validation schemas', () => {
    it('validates restaurant UUIDs and pagination query params', () => {
      expect(
        restaurantIdParamsSchema.safeParse({ id: '11111111-1111-1111-1111-111111111111' }).success
      ).toBe(true);
      expect(restaurantIdParamsSchema.safeParse({ id: 'not-a-uuid' }).success).toBe(false);

      expect(listRestaurantsQuerySchema.safeParse({ limit: '10', offset: '0' }).success).toBe(true);
      expect(listRestaurantsQuerySchema.safeParse({ limit: '0' }).success).toBe(false);
      expect(listRestaurantsQuerySchema.safeParse({ offset: '-1' }).success).toBe(false);
    });
  });

  describe('Dev payment simulator gating', () => {
    afterEach(() => {
      jest.resetModules();
    });

    it('returns 404 when ENABLE_DEV_PAYMENT_SIM=false', async () => {
      process.env.NODE_ENV = 'development';
      process.env.ENABLE_DEV_PAYMENT_SIM = 'false';
      process.env.DATABASE_URL = 'postgresql://tomato:tomato@localhost:5433/tomato?schema=public';
      process.env.REDIS_URL = 'redis://localhost:6379';
      process.env.JWT_SECRET = 'test_jwt_secret_for_unit_tests_at_least_32_chars';
      process.env.PAYMENT_WEBHOOK_SECRET = 'whsec_aiopen_r2_test';

      const { createApp } = await import('../../src/app');
      const app = createApp();

      const res = await request(app)
        .post('/api/payments/dev/pay')
        .send({ orderId: '11111111-1111-1111-1111-111111111111' });
      expect(res.status).toBe(404);
    }, 15_000);

    it('refuses to start when NODE_ENV=production and ENABLE_DEV_PAYMENT_SIM=true', async () => {
      process.env.NODE_ENV = 'production';
      process.env.ENABLE_DEV_PAYMENT_SIM = 'true';
      process.env.ENABLE_EVAL_HOOK = 'false';
      process.env.CORS_ORIGIN = 'https://app.tomato.example';
      process.env.DATABASE_URL = 'postgresql://tomato:tomato@localhost:5433/tomato?schema=public';
      process.env.REDIS_URL = 'redis://localhost:6379';
      process.env.JWT_SECRET = 'test_jwt_secret_for_unit_tests_at_least_32_chars';
      process.env.PAYMENT_WEBHOOK_SECRET = 'whsec_aiopen_r2_test';

      const { createApp } = await import('../../src/app');
      expect(() => createApp()).toThrow(/ENABLE_DEV_PAYMENT_SIM must be false in production/);
    }, 15_000);
  });
});
