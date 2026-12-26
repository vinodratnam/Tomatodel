import { NextFunction, Request, Response } from 'express';
import { AppError } from '../../infra/errors';
import { getRedis } from '../../infra/redis';

export const SUPPORT_RATE_LIMIT_MAX = 10;
export const SUPPORT_RATE_LIMIT_WINDOW_SECONDS = 60;

/**
 * Atomic fixed-window Redis Lua script:
 * Increments the counter and sets EXPIRE only when the window is first created
 * so a key can never remain stuck without a TTL.
 */
const RATE_LIMIT_LUA = `
local key = KEYS[1]
local windowSeconds = tonumber(ARGV[1])
local current = redis.call('INCR', key)
if current == 1 then
  redis.call('EXPIRE', key, windowSeconds)
end
local ttl = redis.call('TTL', key)
return { current, ttl }
`;

export async function enforceSupportRateLimit(
  userId: string,
  maxRequests = SUPPORT_RATE_LIMIT_MAX,
  windowSeconds = SUPPORT_RATE_LIMIT_WINDOW_SECONDS
): Promise<{ count: number; ttlSeconds: number; allowed: boolean }> {
  const redis = getRedis();
  const key = `ratelimit:support:${userId}`;
  const result = (await redis.eval(
    RATE_LIMIT_LUA,
    1,
    key,
    String(windowSeconds)
  )) as [number, number];

  const count = Number(result?.[0] ?? 1);
  const ttlSeconds = Number(result?.[1] ?? windowSeconds);
  return { count, ttlSeconds, allowed: count <= maxRequests };
}

export async function supportRateLimitMiddleware(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    }

    const result = await enforceSupportRateLimit(req.user.userId);
    if (!result.allowed) {
      throw new AppError(
        429,
        'RATE_LIMITED',
        `Too many support requests. Please try again in ${Math.max(1, result.ttlSeconds)} seconds.`
      );
    }
    next();
  } catch (err) {
    next(err);
  }
}
