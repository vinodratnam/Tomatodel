import dotenv from 'dotenv';
import path from 'path';
import { z } from 'zod';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../.env') });

const booleanFromEnv = z
  .enum(['true', 'false'])
  .default('false')
  .transform((value) => value === 'true');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  CORS_ORIGIN: z.string().default('*'),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  REDIS_URL: z.string().min(1, 'REDIS_URL is required'),

  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_EXPIRES_IN: z.string().default('24h'),

  PAYMENT_WEBHOOK_SECRET: z.string().min(1, 'PAYMENT_WEBHOOK_SECRET is required'),
  PAYMENT_WEBHOOK_TOLERANCE_SECONDS: z.coerce.number().int().positive().default(300),

  DISPATCH_OFFER_TTL_SECONDS: z.coerce.number().int().positive().default(30),
  DISPATCH_SEARCH_RADIUS_KM: z.coerce.number().positive().default(5),
  DISPATCH_MAX_ATTEMPTS: z.coerce.number().int().positive().default(5),
  DISPATCH_RETRY_BACKOFF_MS: z.coerce.number().int().positive().default(5000),
  RIDER_LOCATION_TTL_SECONDS: z.coerce.number().int().positive().default(60),
  RIDER_HISTORY_FLUSH_INTERVAL_MS: z.coerce.number().int().positive().default(15000),
  RIDER_HISTORY_BATCH_SIZE: z.coerce.number().int().positive().default(200),

  GROQ_API_KEY: z.string().optional(),
  GROQ_MODEL: z.string().default('llama-3.3-70b-versatile'),

  ENABLE_EVAL_HOOK: booleanFromEnv,
  ENABLE_DEV_PAYMENT_SIM: booleanFromEnv,
  ENABLE_DEV_PASSWORD_RESET_PREVIEW: booleanFromEnv,
  RUN_WORKER_IN_API: booleanFromEnv,
  FRONTEND_URL: z.string().url().default('http://localhost:5173'),
  PASSWORD_RESET_TOKEN_TTL_MINUTES: z.coerce.number().int().min(5).max(120).default(30),
}).superRefine((data, ctx) => {
  if (data.NODE_ENV === 'production') {
    if (data.CORS_ORIGIN.trim() === '*') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['CORS_ORIGIN'],
        message: 'Wildcard CORS_ORIGIN="*" is not allowed in production',
      });
    }
    if (data.ENABLE_DEV_PAYMENT_SIM) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ENABLE_DEV_PAYMENT_SIM'],
        message: 'ENABLE_DEV_PAYMENT_SIM must be false in production',
      });
    }
    if (data.ENABLE_EVAL_HOOK) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ENABLE_EVAL_HOOK'],
        message: 'ENABLE_EVAL_HOOK must be false in production',
      });
    }
    if (data.ENABLE_DEV_PASSWORD_RESET_PREVIEW) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ENABLE_DEV_PASSWORD_RESET_PREVIEW'],
        message: 'ENABLE_DEV_PASSWORD_RESET_PREVIEW must be false in production',
      });
    }
  }
});

export { envSchema };

export type Env = z.infer<typeof envSchema>;

let cachedEnv: Env | null = null;

export function getEnv(): Env {
  if (cachedEnv) {
    return cachedEnv;
  }

  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  cachedEnv = parsed.data;
  return cachedEnv;
}
