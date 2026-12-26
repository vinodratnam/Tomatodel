import { UserRole } from '@prisma/client';
import { Router } from 'express';
import { authenticate, requireRole } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { supportAskHandler } from './support.controller';
import { supportRateLimitMiddleware } from './support.rateLimit';
import { supportAskSchema } from './support.schema';

export function createSupportRouter(): Router {
  const router = Router();

  router.post(
    '/ask',
    authenticate,
    requireRole(UserRole.CUSTOMER, UserRole.ADMIN),
    supportRateLimitMiddleware,
    validate({ body: supportAskSchema }),
    supportAskHandler
  );

  return router;
}
