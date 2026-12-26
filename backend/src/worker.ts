import { getEnv } from './config/env';
import { checkDatabaseConnection, disconnectDatabase } from './infra/db';
import { logger } from './infra/logger';
import { flushPendingOutboxEvents } from './infra/outbox';
import { closeQueues } from './infra/queues';
import { checkRedisConnection, disconnectRedis } from './infra/redis';
import { sweepExpiredOffers } from './modules/dispatch/dispatch.service';
import { startDispatchWorkers } from './modules/dispatch/dispatch.worker';
import {
  ensureLocationConsumerGroup,
  flushRiderLocationHistoryBatch,
} from './modules/riders/riders.service';
import { reconcileActiveOrderSets } from './modules/tracking/tracking.service';

const OUTBOX_POLL_INTERVAL_MS = 1000;
const EXPIRY_SWEEP_INTERVAL_MS = 5000;

export interface WorkerRuntimeHandle {
  close: () => Promise<void>;
}

let activeRuntime: WorkerRuntimeHandle | null = null;
let startingRuntime = false;

/**
 * Starts the background worker runtime (outbox relay, location history flush,
 * BullMQ dispatch & offer-expiry workers, and periodic expiry sweep).
 *
 * Caller must ensure PostgreSQL and Redis connections are already established.
 * Guarded against duplicate initialization within the same Node.js process.
 */
export async function startWorkerRuntime(): Promise<WorkerRuntimeHandle> {
  if (activeRuntime || startingRuntime) {
    throw new Error('Worker runtime is already started or starting in this process');
  }
  startingRuntime = true;

  try {
    const env = getEnv();

    await ensureLocationConsumerGroup();
    const reconciled = await reconcileActiveOrderSets();
    logger.info(reconciled, 'Reconciled active order tracking sets in Redis');

    let flushing = false;
    const outboxTimer = setInterval(() => {
      if (flushing) return;
      flushing = true;
      void flushPendingOutboxEvents()
        .then((stats) => {
          if (stats.claimed > 0) {
            logger.debug(stats, 'Flushed transactional outbox batch');
          }
        })
        .catch((err) => {
          logger.error({ err }, 'Outbox relay polling error');
        })
        .finally(() => {
          flushing = false;
        });
    }, OUTBOX_POLL_INTERVAL_MS);

    let flushingLocationHistory = false;
    const locationHistoryTimer = setInterval(() => {
      if (flushingLocationHistory) return;
      flushingLocationHistory = true;
      void flushRiderLocationHistoryBatch()
        .then((stats) => {
          if (stats.claimed > 0) {
            logger.debug(stats, 'Flushed rider location history batch');
          }
        })
        .catch((err) => {
          logger.error({ err }, 'Rider location history flush error');
        })
        .finally(() => {
          flushingLocationHistory = false;
        });
    }, env.RIDER_HISTORY_FLUSH_INTERVAL_MS);

    const dispatchWorkers = startDispatchWorkers();

    let sweepingExpired = false;
    const expirySweepTimer = setInterval(() => {
      if (sweepingExpired) return;
      sweepingExpired = true;
      void sweepExpiredOffers()
        .then((count) => {
          if (count > 0) {
            logger.debug({ count }, 'Swept expired dispatch offers');
          }
        })
        .catch((err) => {
          logger.error({ err }, 'Expired offer sweep error');
        })
        .finally(() => {
          sweepingExpired = false;
        });
    }, EXPIRY_SWEEP_INTERVAL_MS);

    let closed = false;
    const handle: WorkerRuntimeHandle = {
      close: async () => {
        if (closed) return;
        closed = true;
        clearInterval(outboxTimer);
        clearInterval(locationHistoryTimer);
        clearInterval(expirySweepTimer);
        await dispatchWorkers.close();
        activeRuntime = null;
      },
    };

    activeRuntime = handle;
    logger.info(
      { env: env.NODE_ENV, locationFlushMs: env.RIDER_HISTORY_FLUSH_INTERVAL_MS },
      'Worker runtime active (outbox relay, location flush, dispatch & expiry workers)'
    );
    return handle;
  } finally {
    startingRuntime = false;
  }
}

/**
 * Standalone Background Worker Process entrypoint (`npm run start:worker`).
 */
async function bootstrap(): Promise<void> {
  await checkDatabaseConnection();
  logger.info('Worker PostgreSQL connection established');

  await checkRedisConnection();
  logger.info('Worker Redis connection established');

  const runtime = await startWorkerRuntime();

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'Shutting down background worker gracefully');
    await Promise.allSettled([
      runtime.close(),
      closeQueues(),
      disconnectRedis(),
      disconnectDatabase(),
    ]);
    logger.info('Background worker shutdown complete');
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

if (require.main === module) {
  process.on('unhandledRejection', (reason) => {
    logger.fatal({ reason }, 'Unhandled promise rejection in worker');
    process.exit(1);
  });

  process.on('uncaughtException', (err) => {
    logger.fatal({ err }, 'Uncaught exception in worker');
    process.exit(1);
  });

  bootstrap().catch((err) => {
    logger.fatal({ err }, 'Failed to start background worker');
    process.exit(1);
  });
}
