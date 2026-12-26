import { UserRole } from '@prisma/client';
import request from 'supertest';
import { createApp } from '../../src/app';
import { AppError } from '../../src/infra/errors';
import { authenticate, requireRole } from '../../src/middleware/auth';
import { loginSchema, registerSchema } from '../../src/modules/auth/auth.schema';
import { signAccessToken, verifyAccessToken } from '../../src/modules/auth/jwt';
import { hashPassword, verifyPassword } from '../../src/modules/auth/password';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'postgresql://tomato:tomato@localhost:5433/tomato?schema=public';
process.env.REDIS_URL = 'redis://localhost:6379';
process.env.JWT_SECRET = 'test_jwt_secret_for_unit_tests_at_least_32_chars';
process.env.JWT_EXPIRES_IN = '1h';
process.env.PAYMENT_WEBHOOK_SECRET = 'whsec_aiopen_r2_test';

describe('Auth & Users Unit Tests', () => {
  describe('Password hashing (scrypt)', () => {
    it('hashes and verifies a matching password with unique salts', async () => {
      const hash1 = await hashPassword('SuperSecret123!');
      const hash2 = await hashPassword('SuperSecret123!');

      expect(hash1).not.toBe(hash2);
      expect(await verifyPassword('SuperSecret123!', hash1)).toBe(true);
      expect(await verifyPassword('WrongPassword!', hash1)).toBe(false);
    });

    it('rejects malformed stored hashes safely', async () => {
      expect(await verifyPassword('anything', 'invalid-format')).toBe(false);
      expect(await verifyPassword('anything', 'abc:def')).toBe(false);
    });
  });

  describe('JWT sign & verify', () => {
    it('round-trips a valid access token payload', () => {
      const token = signAccessToken({
        sub: '11111111-1111-1111-1111-111111111111',
        email: 'rider@tomato.local',
        role: UserRole.RIDER,
        riderId: '22222222-2222-2222-2222-222222222222',
      });

      const decoded = verifyAccessToken(token);
      expect(decoded.sub).toBe('11111111-1111-1111-1111-111111111111');
      expect(decoded.role).toBe(UserRole.RIDER);
      expect(decoded.riderId).toBe('22222222-2222-2222-2222-222222222222');
    });

    it('rejects a tampered token with 401 UNAUTHORIZED', () => {
      expect(() => verifyAccessToken('not.a.valid.jwt')).toThrow(AppError);
      try {
        verifyAccessToken('not.a.valid.jwt');
      } catch (err) {
        expect((err as AppError).statusCode).toBe(401);
        expect((err as AppError).code).toBe('UNAUTHORIZED');
      }
    });
  });

  describe('Zod validation schemas', () => {
    it('accepts valid CUSTOMER, RESTAURANT, and RIDER payloads', () => {
      expect(
        registerSchema.safeParse({
          email: 'CUST@Example.com ',
          password: 'password123',
          name: 'Alice',
          role: UserRole.CUSTOMER,
        }).success
      ).toBe(true);

      expect(
        registerSchema.safeParse({
          email: 'rest@example.com',
          password: 'password123',
          name: 'Spice Hub',
          role: UserRole.RESTAURANT,
          lat: 17.49,
          lng: 78.39,
        }).success
      ).toBe(true);

      expect(
        registerSchema.safeParse({
          email: 'rider@example.com',
          password: 'password123',
          name: 'Ravi',
          role: UserRole.RIDER,
          capacity: 2,
        }).success
      ).toBe(true);
    });

    it('rejects public self-registration as ADMIN', () => {
      const result = registerSchema.safeParse({
        email: 'hacker@example.com',
        password: 'password123',
        name: 'Mallory',
        role: UserRole.ADMIN,
      });
      expect(result.success).toBe(false);
    });

    it('rejects login without password', () => {
      const result = loginSchema.safeParse({
        email: 'alice@example.com',
        password: '',
      });
      expect(result.success).toBe(false);
    });
  });

  describe('RBAC middleware', () => {
    it('rejects missing Bearer token in authenticate', () => {
      const req = { headers: {} } as never;
      const next = jest.fn();
      authenticate(req, {} as never, next);

      expect(next).toHaveBeenCalledTimes(1);
      const err = next.mock.calls[0][0] as AppError;
      expect(err).toBeInstanceOf(AppError);
      expect(err.statusCode).toBe(401);
    });

    it('allows permitted role and denies disallowed role in requireRole', () => {
      const guard = requireRole(UserRole.ADMIN, UserRole.RESTAURANT);
      const nextAllowed = jest.fn();
      guard({ user: { userId: 'u1', email: 'a@b.c', role: UserRole.RESTAURANT } } as never, {} as never, nextAllowed);
      expect(nextAllowed).toHaveBeenCalledWith();

      const nextDenied = jest.fn();
      guard({ user: { userId: 'u2', email: 'c@d.e', role: UserRole.CUSTOMER } } as never, {} as never, nextDenied);
      const err = nextDenied.mock.calls[0][0] as AppError;
      expect(err).toBeInstanceOf(AppError);
      expect(err.statusCode).toBe(403);
      expect(err.code).toBe('FORBIDDEN');
    });
  });

  describe('HTTP route validation & authorization (Supertest)', () => {
    const app = createApp();

    it('returns 400 VALIDATION_ERROR for invalid register payload', async () => {
      const res = await request(app).post('/api/auth/register').send({
        email: 'not-an-email',
        password: 'short',
        role: 'CUSTOMER',
      });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('returns 401 UNAUTHORIZED for GET /api/auth/me without token', async () => {
      const res = await request(app).get('/api/auth/me');
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    });

    it('returns 403 FORBIDDEN when a CUSTOMER hits GET /api/users', async () => {
      const customerToken = signAccessToken({
        sub: '11111111-1111-1111-1111-111111111111',
        email: 'cust@example.com',
        role: UserRole.CUSTOMER,
        customerId: '22222222-2222-2222-2222-222222222222',
      });

      const res = await request(app)
        .get('/api/users')
        .set('Authorization', `Bearer ${customerToken}`);

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    it('returns 403 FORBIDDEN when a CUSTOMER tries to view another user profile', async () => {
      const customerToken = signAccessToken({
        sub: '11111111-1111-1111-1111-111111111111',
        email: 'cust@example.com',
        role: UserRole.CUSTOMER,
        customerId: '22222222-2222-2222-2222-222222222222',
      });

      const res = await request(app)
        .get('/api/users/33333333-3333-3333-3333-333333333333')
        .set('Authorization', `Bearer ${customerToken}`);

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });
  });
});
