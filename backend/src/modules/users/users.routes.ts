import { UserRole } from '@prisma/client';
import { Router } from 'express';
import { authenticate, requireRole } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { getMeHandler, getUserByIdHandler, listUsersHandler } from './users.controller';
import { listUsersQuerySchema, userIdParamsSchema } from './users.schema';

export function createUsersRouter(): Router {
  const router = Router();

  router.use(authenticate);

  router.get('/me', getMeHandler);
  router.get(
    '/',
    requireRole(UserRole.ADMIN),
    validate({ query: listUsersQuerySchema }),
    listUsersHandler
  );
  router.get('/:id', validate({ params: userIdParamsSchema }), getUserByIdHandler);

  return router;
}
