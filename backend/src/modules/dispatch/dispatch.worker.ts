import { Worker } from 'bullmq';
import Redis from 'ioredis';
import { logger } from '../../infra/logger';
import {
  DispatchOrderJobData,
  OfferExpiryJobData,
  QUEUE_NAMES,
} from '../../infra/queues';
import { createRedisConnection } from '../../infra/redis';
import { dispatchOrder, expireOffer } from './dispatch.service';

export interface DispatchWorkersHandle {
  close: () => Promise<void>;
}

export function startDispatchWorkers(): DispatchWorkersHandle {
  const dispatchConn: Redis = createRedisConnection();
  const expiryConn: Redis = createRedisConnection();

  const dispatchWorker = new Worker<DispatchOrderJobData>(
    QUEUE_NAMES.dispatch,
    async (job) => {
      const outcome = await dispatchOrder(job.data);
      logger.debug({ jobId: job.id, orderId: job.data.orderId, outcome }, 'Processed dispatch job');
      return outcome;
    },
    { connection: dispatchConn, concurrency: 5 }
  );

  const expiryWorker = new Worker<OfferExpiryJobData>(
    QUEUE_NAMES.offerExpiry,
    async (job) => {
      const expired = await expireOffer(job.data.offerId);
      logger.debug(
        { jobId: job.id, offerId: job.data.offerId, expired },
        'Processed offer expiry job'
      );
      return { expired };
    },
    { connection: expiryConn, concurrency: 5 }
  );

  dispatchWorker.on('failed', (job, err) => {
    logger.error({ jobId: job?.id, err }, 'Dispatch worker job failed');
  });
  expiryWorker.on('failed', (job, err) => {
    logger.error({ jobId: job?.id, err }, 'Offer expiry worker job failed');
  });

  return {
    close: async () => {
      await Promise.allSettled([dispatchWorker.close(), expiryWorker.close()]);
      await Promise.allSettled([
        dispatchConn.quit().catch(() => dispatchConn.disconnect()),
        expiryConn.quit().catch(() => expiryConn.disconnect()),
      ]);
    },
  };
}
