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

/**
 * Background Worker Process entrypoint.
 * Relays transactional outbox events (e.g., ORDER_READY) to BullMQ.
 * Dispatch, offer expiry, and location-history processors will be registered here in subsequent modules.
 */
async function bootstrap(): Promise<void> {
  const env = getEnv();

  await checkDatabaseConnection();
  logger.info('Worker PostgreSQL connection established');

  await checkRedisConnection();
  logger.info('Worker Redis connection established');

  let flushing = false;
  const outboxTimer = setInterval(async () => {
    if (flushing) return;
    flushing = true;
    try {
      const stats = await flushPendingOutboxEvents();
      if (stats.claimed > 0) {
        logger.debug(stats, 'Flushed transactional outbox batch');
      }
    } catch (err) {
      logger.error({ err }, 'Outbox relay polling error');
    } finally {
      flushing = false;
    }
  }, OUTBOX_POLL_INTERVAL_MS);

  await ensureLocationConsumerGroup();
  const reconciled = await reconcileActiveOrderSets();
  logger.info(reconciled, 'Reconciled active order tracking sets in Redis');

  let flushingLocationHistory = false;
  const locationHistoryTimer = setInterval(async () => {
    if (flushingLocationHistory) return;
    flushingLocationHistory = true;
    try {
      const stats = await flushRiderLocationHistoryBatch();
      if (stats.claimed > 0) {
        logger.debug(stats, 'Flushed rider location history batch');
      }
    } catch (err) {
      logger.error({ err }, 'Rider location history flush error');
    } finally {
      flushingLocationHistory = false;
    }
  }, env.RIDER_HISTORY_FLUSH_INTERVAL_MS);

  const dispatchWorkers = startDispatchWorkers();

  let sweepingExpired = false;
  const expirySweepTimer = setInterval(async () => {
    if (sweepingExpired) return;
    sweepingExpired = true;
    try {
      const count = await sweepExpiredOffers();
      if (count > 0) {
        logger.debug({ count }, 'Swept expired dispatch offers');
      }
    } catch (err) {
      logger.error({ err }, 'Expired offer sweep error');
    } finally {
      sweepingExpired = false;
    }
  }, EXPIRY_SWEEP_INTERVAL_MS);

  logger.info(
    { env: env.NODE_ENV, locationFlushMs: env.RIDER_HISTORY_FLUSH_INTERVAL_MS },
    'Tomato background worker ready (outbox relay, location flush, dispatch & expiry workers active)'
  );

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Shutting down background worker gracefully');
    clearInterval(outboxTimer);
    clearInterval(locationHistoryTimer);
    clearInterval(expirySweepTimer);
    await Promise.allSettled([
      dispatchWorkers.close(),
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
