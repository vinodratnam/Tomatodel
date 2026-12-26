import { createApp } from './app';
import { getEnv } from './config/env';
import { checkDatabaseConnection, disconnectDatabase } from './infra/db';
import { logger } from './infra/logger';
import { closeQueues } from './infra/queues';
import { checkRedisConnection, disconnectRedis } from './infra/redis';
import { closeTrackingBroker } from './modules/tracking/tracking.broker';
import { startWorkerRuntime, WorkerRuntimeHandle } from './worker';

async function bootstrap(): Promise<void> {
  const env = getEnv();

  await checkDatabaseConnection();
  logger.info('PostgreSQL connection established');

  await checkRedisConnection();
  logger.info('Redis connection established');

  const app = createApp();
  let workerRuntime: WorkerRuntimeHandle | null = null;

  if (env.RUN_WORKER_IN_API) {
    workerRuntime = await startWorkerRuntime();
    logger.info('In-process worker runtime enabled (RUN_WORKER_IN_API=true)');
  }

  const server = app.listen(env.PORT, () => {
    logger.info(
      { port: env.PORT, env: env.NODE_ENV, workerInApi: env.RUN_WORKER_IN_API },
      'Tomato API server listening'
    );
  });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'Shutting down API server gracefully');

    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });

    await Promise.allSettled([
      workerRuntime ? workerRuntime.close() : Promise.resolve(),
      closeTrackingBroker(),
      closeQueues(),
      disconnectRedis(),
      disconnectDatabase(),
    ]);
    logger.info('API server shutdown complete');
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

process.on('unhandledRejection', (reason) => {
  logger.fatal({ reason }, 'Unhandled promise rejection in API server');
  process.exit(1);
});

process.on('uncaughtException', (err) => {
  logger.fatal({ err }, 'Uncaught exception in API server');
  process.exit(1);
});

bootstrap().catch((err) => {
  logger.fatal({ err }, 'Failed to start API server');
  process.exit(1);
});
