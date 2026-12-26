import crypto from 'crypto';
import request from 'supertest';
import { createApp } from '../../src/app';
import { envSchema } from '../../src/config/env';
import { disconnectDatabase, getPrisma } from '../../src/infra/db';
import { closeQueues } from '../../src/infra/queues';
import { disconnectRedis } from '../../src/infra/redis';

process.env.NODE_ENV = 'development';
process.env.ENABLE_DEV_PASSWORD_RESET_PREVIEW = 'true';

describe('Password Reset Flow (PostgreSQL Integration)', () => {
  const app = createApp();
  const prisma = getPrisma();
  const testEmail = `pwd-reset-${crypto.randomUUID()}@tomato.local`;
  let createdUserId: string | null = null;

  beforeAll(async () => {
    const res = await request(app).post('/api/auth/register').send({
      name: 'Reset Test Customer',
      email: testEmail,
      password: 'OldPassword123!',
      role: 'CUSTOMER',
    });
    expect(res.status).toBe(201);
    createdUserId = res.body.user.id;
  });

  afterAll(async () => {
    try {
      if (createdUserId) {
        await prisma.passwordResetToken.deleteMany({ where: { userId: createdUserId } });
        await prisma.user.deleteMany({ where: { id: createdUserId } });
      }
    } finally {
      await Promise.allSettled([closeQueues(), disconnectRedis(), disconnectDatabase()]);
    }
  });

  it('rejects ENABLE_DEV_PASSWORD_RESET_PREVIEW=true in production env config', () => {
    const parsed = envSchema.safeParse({
      NODE_ENV: 'production',
      CORS_ORIGIN: 'https://tomato.example.com',
      DATABASE_URL: 'postgresql://user:pass@localhost:5433/db',
      REDIS_URL: 'redis://localhost:6379',
      JWT_SECRET: 'x'.repeat(32),
      PAYMENT_WEBHOOK_SECRET: 'whsec_test',
      ENABLE_EVAL_HOOK: 'false',
      ENABLE_DEV_PAYMENT_SIM: 'false',
      ENABLE_DEV_PASSWORD_RESET_PREVIEW: 'true',
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(
        parsed.error.issues.some((i) => i.path.includes('ENABLE_DEV_PASSWORD_RESET_PREVIEW'))
      ).toBe(true);
    }
  });

  it('returns generic 200 without devResetUrl for unknown email', async () => {
    const res = await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: 'does-not-exist-9999@tomato.local' });
    expect(res.status).toBe(200);
    expect(res.body.message).toMatch(/If an account/i);
    expect(res.body.devResetUrl).toBeUndefined();
  });

  it('stores only hashed token, resets password once, and rejects token replay & expired tokens', async () => {
    const forgotRes = await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: testEmail });
    expect(forgotRes.status).toBe(200);
    expect(forgotRes.body.devResetUrl).toContain('/reset-password?token=');

    const parsedUrl = new URL(forgotRes.body.devResetUrl);
    const rawToken = parsedUrl.searchParams.get('token');
    expect(rawToken).toBeTruthy();

    // Confirm raw token is NOT stored in PostgreSQL; only SHA-256 hash is stored
    const expectedHash = crypto.createHash('sha256').update(rawToken!).digest('hex');
    const dbToken = await prisma.passwordResetToken.findUnique({
      where: { tokenHash: expectedHash },
    });
    expect(dbToken).not.toBeNull();
    expect(dbToken!.tokenHash).not.toBe(rawToken);
    expect(dbToken!.usedAt).toBeNull();

    // Reset password succeeds
    const resetRes = await request(app)
      .post('/api/auth/reset-password')
      .send({ token: rawToken, password: 'NewPassword456!' });
    expect(resetRes.status).toBe(200);

    // Old password rejected; new password succeeds
    const oldLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: testEmail, password: 'OldPassword123!' });
    expect(oldLogin.status).toBe(401);

    const newLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: testEmail, password: 'NewPassword456!' });
    expect(newLogin.status).toBe(200);

    // Replaying the same token fails
    const replayRes = await request(app)
      .post('/api/auth/reset-password')
      .send({ token: rawToken, password: 'AnotherPassword789!' });
    expect(replayRes.status).toBe(400);

    // Expired token fails
    const expiredRaw = crypto.randomBytes(32).toString('hex');
    await prisma.passwordResetToken.create({
      data: {
        userId: createdUserId!,
        tokenHash: crypto.createHash('sha256').update(expiredRaw).digest('hex'),
        expiresAt: new Date(Date.now() - 60_000),
      },
    });
    const expiredRes = await request(app)
      .post('/api/auth/reset-password')
      .send({ token: expiredRaw, password: 'ExpiredPassword999!' });
    expect(expiredRes.status).toBe(400);
  });
});
