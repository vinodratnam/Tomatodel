import { Router } from 'express';
import { authenticate } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { orderIdParamsSchema } from '../orders/orders.schema';
import { trackOrderHandler } from './tracking.controller';

export function createTrackingRouter(): Router {
  const router = Router();

  // Bearer-header authentication only (never query-param JWTs).
  router.get(
    '/:id/track',
    authenticate,
    validate({ params: orderIdParamsSchema }),
    trackOrderHandler
  );

  return router;
}
