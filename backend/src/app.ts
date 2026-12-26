import cors from 'cors';
import express, { Express, Request, Response } from 'express';
import helmet from 'helmet';
import pinoHttp from 'pino-http';
import swaggerUi from 'swagger-ui-express';
import { getEnv } from './config/env';
import { checkDatabaseConnection } from './infra/db';
import { logger } from './infra/logger';
import { checkRedisConnection } from './infra/redis';
import { openApiSpec } from './infra/swagger';
import { errorHandler } from './middleware/errorHandler';
import { createSupportRouter } from './modules/ai-support/support.routes';
import { createAuthRouter } from './modules/auth/auth.routes';
import { createEvalRouter } from './modules/eval/eval.routes';
import { createOrdersRouter } from './modules/orders/orders.routes';
import { createDevPaymentsRouter, createPaymentsRouter } from './modules/payments/payments.routes';
import { createRestaurantsRouter } from './modules/restaurants/restaurants.routes';
import { createRidersRouter } from './modules/riders/riders.routes';
import { createTrackingRouter } from './modules/tracking/tracking.routes';
import { createUsersRouter } from './modules/users/users.routes';

export function createApp(): Express {
  const env = getEnv();
  const app = express();

  // Trust the first reverse proxy hop (e.g. Render) so req.ip reflects the real client IP for rate limiting.
  if (env.NODE_ENV === 'production') {
    app.set('trust proxy', 1);
  }

  app.use(helmet());
  app.use(cors({ origin: env.CORS_ORIGIN }));
  app.use(
    pinoHttp({
      logger,
      autoLogging: env.NODE_ENV !== 'test',
    })
  );
  // Payments webhook requires the exact unmodified raw body for HMAC-SHA256 verification.
  app.use('/api/payments', createPaymentsRouter());

  app.use(express.json({ limit: '100kb' }));

  // OpenAPI JSON spec and Swagger UI documentation.
  app.get('/docs.json', (_req: Request, res: Response) => {
    res.status(200).json(openApiSpec);
  });
  app.use(
    '/docs',
    helmet({ contentSecurityPolicy: false }),
    swaggerUi.serve,
    swaggerUi.setup(openApiSpec, { customSiteTitle: 'Tomato Dispatch Engine API Docs' })
  );

  app.get('/health', async (_req: Request, res: Response) => {
    const checks: { database: boolean; redis: boolean } = {
      database: false,
      redis: false,
    };

    try {
      checks.database = await checkDatabaseConnection();
    } catch (err) {
      logger.error({ err }, 'Health check failed for PostgreSQL');
    }

    try {
      checks.redis = await checkRedisConnection();
    } catch (err) {
      logger.error({ err }, 'Health check failed for Redis');
    }

    const healthy = checks.database && checks.redis;
    res.status(healthy ? 200 : 503).json({
      status: healthy ? 'ok' : 'degraded',
      checks,
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/auth', createAuthRouter());
  app.use('/api/users', createUsersRouter());
  app.use('/api/restaurants', createRestaurantsRouter());
  app.use('/api/orders', createOrdersRouter());
  app.use('/api/orders', createTrackingRouter());
  app.use('/api/riders', createRidersRouter());
  app.use('/api/support', createSupportRouter());

  if (env.NODE_ENV === 'development' && env.ENABLE_DEV_PAYMENT_SIM) {
    app.use('/api/payments', createDevPaymentsRouter());
  }

  if (env.ENABLE_EVAL_HOOK) {
    app.use('/api/eval', createEvalRouter());
  }

  // Centralized error handler (must be registered last).
  app.use(errorHandler);

  return app;
}
