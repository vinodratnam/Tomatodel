import { envSchema } from '../../src/config/env';

const baseValidEnv = {
  NODE_ENV: 'production',
  PORT: '3000',
  LOG_LEVEL: 'info',
  CORS_ORIGIN: 'https://app.tomato.example',
  DATABASE_URL: 'postgresql://tomato:tomato@localhost:5433/tomato?schema=public',
  REDIS_URL: 'redis://localhost:6379',
  JWT_SECRET: 'a_very_strong_random_jwt_secret_at_least_32_characters_long',
  PAYMENT_WEBHOOK_SECRET: 'whsec_test_secret_value',
  ENABLE_EVAL_HOOK: 'false',
  ENABLE_DEV_PAYMENT_SIM: 'false',
};

describe('Phase 10C Security Remediation', () => {
  it('accepts a valid hardened production env configuration', () => {
    const parsed = envSchema.safeParse(baseValidEnv);
    expect(parsed.success).toBe(true);
  });

  it('rejects JWT_SECRET shorter than 32 characters', () => {
    const parsed = envSchema.safeParse({
      ...baseValidEnv,
      JWT_SECRET: 'too_short_secret_16',
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues.some((i) => i.path.includes('JWT_SECRET'))).toBe(true);
    }
  });

  it('rejects wildcard CORS_ORIGIN="*" in production', () => {
    const parsed = envSchema.safeParse({
      ...baseValidEnv,
      CORS_ORIGIN: '*',
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues.some((i) => i.path.includes('CORS_ORIGIN'))).toBe(true);
    }
  });

  it('refuses ENABLE_DEV_PAYMENT_SIM=true in production', () => {
    const parsed = envSchema.safeParse({
      ...baseValidEnv,
      ENABLE_DEV_PAYMENT_SIM: 'true',
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues.some((i) => i.path.includes('ENABLE_DEV_PAYMENT_SIM'))).toBe(true);
    }
  });

  it('refuses ENABLE_EVAL_HOOK=true in production', () => {
    const parsed = envSchema.safeParse({
      ...baseValidEnv,
      ENABLE_EVAL_HOOK: 'true',
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues.some((i) => i.path.includes('ENABLE_EVAL_HOOK'))).toBe(true);
    }
  });
});
