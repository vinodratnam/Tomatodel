import { NextFunction, Request, Response } from 'express';
import { getEnv } from '../config/env';
import { AppError } from '../infra/errors';
import { getRedis } from '../infra/redis';

const FIXED_WINDOW_LUA = `
local key = KEYS[1]
local windowSeconds = tonumber(ARGV[1])
local current = redis.call('INCR', key)
if current == 1 then
  redis.call('EXPIRE', key, windowSeconds)
end
local ttl = redis.call('TTL', key)
return { current, ttl }
`;

export interface RateLimiterOptions {
  namespace: string;
  maxRequests: number;
  windowSeconds: number;
  keyFn: (req: Request) => string;
  /** Skip in automated tests unless explicitly testing the limiter itself. */
  skipInTest?: boolean;
}

export async function checkRateLimit(
  key: string,
  maxRequests: number,
  windowSeconds: number
): Promise<{ count: number; ttlSeconds: number; allowed: boolean }> {
  const redis = getRedis();
  const result = (await redis.eval(
    FIXED_WINDOW_LUA,
    1,
    key,
    String(windowSeconds)
  )) as [number, number];

  const count = Number(result?.[0] ?? 1);
  const ttlSeconds = Number(result?.[1] ?? windowSeconds);
  return { count, ttlSeconds, allowed: count <= maxRequests };
}

export function createRateLimiter(options: RateLimiterOptions) {
  const { namespace, maxRequests, windowSeconds, keyFn, skipInTest = true } = options;

  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      if (skipInTest && getEnv().NODE_ENV === 'test') {
        next();
        return;
      }

      const id = keyFn(req);
      const result = await checkRateLimit(`ratelimit:${namespace}:${id}`, maxRequests, windowSeconds);
      if (!result.allowed) {
        throw new AppError(
          429,
          'RATE_LIMITED',
          `Too many requests. Please try again in ${Math.max(1, result.ttlSeconds)} seconds.`
        );
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}
