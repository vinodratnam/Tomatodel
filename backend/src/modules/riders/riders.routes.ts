import { UserRole } from '@prisma/client';
import { Router } from 'express';
import { authenticate, requireRole } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import {
  acceptOfferHandler,
  getRiderOffersHandler,
  rejectOfferHandler,
} from '../dispatch/dispatch.controller';
import { riderOfferParamsSchema } from '../dispatch/dispatch.schema';
import { updateRiderLocationHandler } from './riders.controller';
import { riderIdParamsSchema, updateRiderLocationSchema } from './riders.schema';

export function createRidersRouter(): Router {
  const router = Router();

  router.post(
    '/:id/location',
    authenticate,
    requireRole(UserRole.RIDER),
    validate({ params: riderIdParamsSchema, body: updateRiderLocationSchema }),
    updateRiderLocationHandler
  );

  router.get(
    '/:id/offers',
    authenticate,
    requireRole(UserRole.RIDER),
    validate({ params: riderIdParamsSchema }),
    getRiderOffersHandler
  );

  router.post(
    '/:id/offers/:offerId/accept',
    authenticate,
    requireRole(UserRole.RIDER),
    validate({ params: riderOfferParamsSchema }),
    acceptOfferHandler
  );

  router.post(
    '/:id/offers/:offerId/reject',
    authenticate,
    requireRole(UserRole.RIDER),
    validate({ params: riderOfferParamsSchema }),
    rejectOfferHandler
  );

  return router;
}
