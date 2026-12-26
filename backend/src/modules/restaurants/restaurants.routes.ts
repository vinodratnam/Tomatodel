import { UserRole } from '@prisma/client';
import { Router } from 'express';
import { authenticate, requireRole } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import {
  createOwnMenuItemHandler,
  deactivateOwnMenuItemHandler,
  getOwnMenuHandler,
  getRestaurantHandler,
  getRestaurantMenuHandler,
  listRestaurantsHandler,
  updateOwnMenuItemHandler,
} from './restaurants.controller';
import {
  createMenuItemSchema,
  listRestaurantsQuerySchema,
  menuItemIdParamsSchema,
  restaurantIdParamsSchema,
  updateMenuItemSchema,
} from './restaurants.schema';

export function createRestaurantsRouter(): Router {
  const router = Router();

  // Restaurant-owned menu management routes (MUST be mounted BEFORE /:id).
  router.get('/me/menu', authenticate, requireRole(UserRole.RESTAURANT), getOwnMenuHandler);
  router.post(
    '/me/menu',
    authenticate,
    requireRole(UserRole.RESTAURANT),
    validate({ body: createMenuItemSchema }),
    createOwnMenuItemHandler
  );
  router.patch(
    '/me/menu/:itemId',
    authenticate,
    requireRole(UserRole.RESTAURANT),
    validate({ params: menuItemIdParamsSchema, body: updateMenuItemSchema }),
    updateOwnMenuItemHandler
  );
  router.delete(
    '/me/menu/:itemId',
    authenticate,
    requireRole(UserRole.RESTAURANT),
    validate({ params: menuItemIdParamsSchema }),
    deactivateOwnMenuItemHandler
  );

  // Public discovery routes.
  router.get('/', validate({ query: listRestaurantsQuerySchema }), listRestaurantsHandler);
  router.get('/:id', validate({ params: restaurantIdParamsSchema }), getRestaurantHandler);
  router.get(
    '/:id/menu',
    validate({ params: restaurantIdParamsSchema }),
    getRestaurantMenuHandler
  );

  return router;
}
