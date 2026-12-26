import { Router } from 'express';
import { authenticate } from '../../middleware/auth';
import { createRateLimiter } from '../../middleware/rateLimit';
import { validate } from '../../middleware/validate';
import {
  forgotPasswordHandler,
  loginHandler,
  meHandler,
  registerHandler,
  resetPasswordHandler,
} from './auth.controller';
import {
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
} from './auth.schema';

const authRateLimiter = createRateLimiter({
  namespace: 'auth',
  maxRequests: 20,
  windowSeconds: 60,
  keyFn: (req) => req.ip || 'unknown',
});

export function createAuthRouter(): Router {
  const router = Router();

  router.post('/register', authRateLimiter, validate({ body: registerSchema }), registerHandler);
  router.post('/login', authRateLimiter, validate({ body: loginSchema }), loginHandler);
  router.post(
    '/forgot-password',
    authRateLimiter,
    validate({ body: forgotPasswordSchema }),
    forgotPasswordHandler
  );
  router.post(
    '/reset-password',
    authRateLimiter,
    validate({ body: resetPasswordSchema }),
    resetPasswordHandler
  );
  router.get('/me', authenticate, meHandler);

  return router;
}
