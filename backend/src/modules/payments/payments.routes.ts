import { UserRole } from '@prisma/client';
import express, { Router } from 'express';
import { authenticate, requireRole } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { devPayOrderHandler, paymentWebhookHandler } from './payments.controller';
import { devPayOrderSchema } from './payments.schema';

export function createPaymentsRouter(): Router {
  const router = Router();

  // Must be mounted BEFORE global express.json() so the exact raw Buffer is preserved for HMAC verification.
  router.post(
    '/webhook',
    express.raw({ type: 'application/json', limit: '1mb' }),
    paymentWebhookHandler
  );

  return router;
}

/**
 * Dev-only mock payment simulator router.
 * Only mounted when NODE_ENV === 'development' AND ENABLE_DEV_PAYMENT_SIM === true.
 */
export function createDevPaymentsRouter(): Router {
  const router = Router();

  router.post(
    '/dev/pay',
    authenticate,
    requireRole(UserRole.CUSTOMER),
    validate({ body: devPayOrderSchema }),
    devPayOrderHandler
  );

  return router;
}