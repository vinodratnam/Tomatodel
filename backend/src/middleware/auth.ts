import { UserRole } from '@prisma/client';
import { NextFunction, Request, Response } from 'express';
import { AppError } from '../infra/errors';
import { verifyAccessToken } from '../modules/auth/jwt';

function extractToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    return token.length > 0 ? token : null;
  }
  return null;
}

export function authenticate(req: Request, _res: Response, next: NextFunction): void {
  try {
    const token = extractToken(req);
    if (!token) {
      throw new AppError(401, 'UNAUTHORIZED', 'Missing Bearer authentication token');
    }

    const payload = verifyAccessToken(token);
    req.user = {
      userId: payload.sub,
      email: payload.email,
      role: payload.role,
      ...(payload.customerId ? { customerId: payload.customerId } : {}),
      ...(payload.restaurantId ? { restaurantId: payload.restaurantId } : {}),
      ...(payload.riderId ? { riderId: payload.riderId } : {}),
    };
    next();
  } catch (err) {
    next(err);
  }
}

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new AppError(401, 'UNAUTHORIZED', 'Authentication required'));
      return;
    }

    if (!allowedRoles.includes(req.user.role)) {
      next(
        new AppError(
          403,
          'FORBIDDEN',
          `Role ${req.user.role} is not permitted to access this resource`
        )
      );
      return;
    }

    next();
  };
}
