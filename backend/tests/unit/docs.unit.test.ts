import request from 'supertest';
import { createApp } from '../../src/app';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'postgresql://tomato:tomato@localhost:5433/tomato?schema=public';
process.env.REDIS_URL = 'redis://localhost:6379';
process.env.JWT_SECRET = 'test_jwt_secret_for_unit_tests_at_least_32_chars';
process.env.PAYMENT_WEBHOOK_SECRET = 'whsec_aiopen_r2_test';

const REQUIRED_PATHS = [
  '/health',
  '/api/auth/register',
  '/api/auth/login',
  '/api/auth/me',
  '/api/users/me',
  '/api/users',
  '/api/users/{id}',
  '/api/eval/actors',
  '/api/restaurants',
  '/api/restaurants/{id}',
  '/api/restaurants/{id}/menu',
  '/api/orders',
  '/api/orders/{id}',
  '/api/orders/{id}/status',
  '/api/orders/{id}/track',
  '/api/payments/webhook',
  '/api/payments/dev/pay',
  '/api/riders/{id}/location',
  '/api/riders/{id}/offers',
  '/api/riders/{id}/offers/{offerId}/accept',
  '/api/riders/{id}/offers/{offerId}/reject',
  '/api/support/ask',
];

describe('Swagger / OpenAPI Documentation', () => {
  const app = createApp();

  it('serves Swagger UI at GET /docs/', async () => {
    const res = await request(app).get('/docs/').redirects(1);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.text.toLowerCase()).toContain('swagger');
  });

  it('serves valid OpenAPI 3.0.3 JSON at GET /docs.json covering all routes without leaking secrets', async () => {
    const res = await request(app).get('/docs.json');
    expect(res.status).toBe(200);
    expect(res.body.openapi).toBe('3.0.3');
    expect(res.body.info?.title).toBe('Tomato Dispatch Engine API');
    expect(res.body.components?.securitySchemes?.bearerAuth?.type).toBe('http');

    for (const p of REQUIRED_PATHS) {
      expect(res.body.paths[p]).toBeDefined();
    }

    // Ensure no real secrets or hardcoded test secrets are exposed in the spec.
    const serialized = JSON.stringify(res.body);
    expect(serialized).not.toContain('whsec_aiopen_r2_test');
    expect(serialized).not.toContain('test_jwt_secret_for_unit_tests');
  });
});
