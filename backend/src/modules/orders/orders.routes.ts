import { UserRole } from '@prisma/client';
import { Router } from 'express';
import { authenticate, requireRole } from '../../middleware/auth';
import { createRateLimiter } from '../../middleware/rateLimit';
import { validate } from '../../middleware/validate';
import {
  createOrderHandler,
  getOrderHandler,
  listOrdersHandler,
  updateOrderStatusHandler,
} from './orders.controller';
import {
  createOrderSchema,
  listOrdersQuerySchema,
  orderIdParamsSchema,
  updateOrderStatusSchema,
} from './orders.schema';

const createOrderRateLimiter = createRateLimiter({
  namespace: 'orders-create',
  maxRequests: 30,
  windowSeconds: 60,
  keyFn: (req) => req.user?.userId || req.ip || 'unknown',
});

export function createOrdersRouter(): Router {
  const router = Router();

  router.use(authenticate);

  router.get(
    '/',
    requireRole(UserRole.CUSTOMER, UserRole.RESTAURANT, UserRole.ADMIN),
    validate({ query: listOrdersQuerySchema }),
    listOrdersHandler
  );

  router.post(
    '/',
    requireRole(UserRole.CUSTOMER),
    createOrderRateLimiter,
    validate({ body: createOrderSchema }),
    createOrderHandler
  );
  router.get('/:id', validate({ params: orderIdParamsSchema }), getOrderHandler);
  router.post(
    '/:id/status',
    validate({ params: orderIdParamsSchema, body: updateOrderStatusSchema }),
    updateOrderStatusHandler
  );

  return router;
}
