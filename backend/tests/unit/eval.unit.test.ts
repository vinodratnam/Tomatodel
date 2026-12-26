import request from 'supertest';
import { createEvalActorsSchema } from '../../src/modules/eval/eval.schema';

describe('Eval Hook Unit Tests', () => {
  describe('Zod validation schema', () => {
    it('accepts the exact contest payload', () => {
      const parsed = createEvalActorsSchema.safeParse({
        riders: 10,
        restaurants: 2,
        customers: 5,
        near: { lat: 17.49, lng: 78.39 },
        rider_capacity: 2,
      });
      expect(parsed.success).toBe(true);
    });

    it('rejects negative counts, invalid coordinates, and non-positive capacity', () => {
      expect(
        createEvalActorsSchema.safeParse({
          riders: -1,
          restaurants: 1,
          customers: 1,
          near: { lat: 17.49, lng: 78.39 },
          rider_capacity: 2,
        }).success
      ).toBe(false);

      expect(
        createEvalActorsSchema.safeParse({
          riders: 1,
          restaurants: 1,
          customers: 1,
          near: { lat: 99, lng: 78.39 },
          rider_capacity: 2,
        }).success
      ).toBe(false);

      expect(
        createEvalActorsSchema.safeParse({
          riders: 1,
          restaurants: 1,
          customers: 1,
          near: { lat: 17.49, lng: 78.39 },
          rider_capacity: 0,
        }).success
      ).toBe(false);
    });
  });

  describe('Feature flag gating (ENABLE_EVAL_HOOK)', () => {
    afterEach(() => {
      jest.resetModules();
    });

    it('does not mount POST /api/eval/actors when ENABLE_EVAL_HOOK=false', async () => {
      process.env.NODE_ENV = 'test';
      process.env.DATABASE_URL = 'postgresql://tomato:tomato@localhost:5433/tomato?schema=public';
      process.env.REDIS_URL = 'redis://localhost:6379';
      process.env.JWT_SECRET = 'test_jwt_secret_for_unit_tests_at_least_32_chars';
      process.env.PAYMENT_WEBHOOK_SECRET = 'whsec_aiopen_r2_test';
      process.env.ENABLE_EVAL_HOOK = 'false';

      const { createApp } = await import('../../src/app');
      const app = createApp();

      const res = await request(app)
        .post('/api/eval/actors')
        .send({
          riders: 1,
          restaurants: 1,
          customers: 1,
          near: { lat: 17.49, lng: 78.39 },
          rider_capacity: 2,
        });

      expect(res.status).toBe(404);
    }, 15_000);

    it('returns 400 VALIDATION_ERROR on invalid payload when ENABLE_EVAL_HOOK=true', async () => {
      process.env.NODE_ENV = 'test';
      process.env.DATABASE_URL = 'postgresql://tomato:tomato@localhost:5433/tomato?schema=public';
      process.env.REDIS_URL = 'redis://localhost:6379';
      process.env.JWT_SECRET = 'test_jwt_secret_for_unit_tests_at_least_32_chars';
      process.env.PAYMENT_WEBHOOK_SECRET = 'whsec_aiopen_r2_test';
      process.env.ENABLE_EVAL_HOOK = 'true';

      const { createApp } = await import('../../src/app');
      const app = createApp();

      const res = await request(app)
        .post('/api/eval/actors')
        .send({
          riders: 2,
          near: { lat: 200, lng: 78.39 },
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });
  });
});
