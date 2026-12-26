import { Queue } from 'bullmq';
import Redis from 'ioredis';
import { createRedisConnection } from './redis';

export const QUEUE_NAMES = {
  dispatch: 'dispatch-orders',
  offerExpiry: 'offer-expiry',
} as const;

export interface DispatchOrderJobData {
  orderId: string;
  attempt: number;
  expectedSearchRetry: number;
}

export interface OfferExpiryJobData {
  offerId: string;
  orderId: string;
  riderId: string;
}

let dispatchQueue: Queue<DispatchOrderJobData> | null = null;
let dispatchConnection: Redis | null = null;

let offerExpiryQueue: Queue<OfferExpiryJobData> | null = null;
let offerExpiryConnection: Redis | null = null;

export function getDispatchQueue(): Queue<DispatchOrderJobData> {
  if (!dispatchQueue) {
    dispatchConnection = createRedisConnection();
    dispatchQueue = new Queue<DispatchOrderJobData>(QUEUE_NAMES.dispatch, {
      connection: dispatchConnection,
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 1000 },
        removeOnComplete: 500,
        removeOnFail: 1000,
      },
    });
  }
  return dispatchQueue;
}

export function getOfferExpiryQueue(): Queue<OfferExpiryJobData> {
  if (!offerExpiryQueue) {
    offerExpiryConnection = createRedisConnection();
    offerExpiryQueue = new Queue<OfferExpiryJobData>(QUEUE_NAMES.offerExpiry, {
      connection: offerExpiryConnection,
      defaultJobOptions: {
        attempts: 5,
        backoff: { type: 'exponential', delay: 500 },
        removeOnComplete: 500,
        removeOnFail: 1000,
      },
    });
  }
  return offerExpiryQueue;
}

/**
 * Closes BullMQ Queue instances AND disconnects the dedicated ioredis connections
 * supplied to them (BullMQ's queue.close() does not close externally created connections).
 */
export async function closeQueues(): Promise<void> {
  const tasks: Promise<unknown>[] = [];

  if (dispatchQueue) {
    const q = dispatchQueue;
    dispatchQueue = null;
    tasks.push(q.close());
  }
  if (offerExpiryQueue) {
    const q = offerExpiryQueue;
    offerExpiryQueue = null;
    tasks.push(q.close());
  }

  await Promise.allSettled(tasks);

  const redisClosers: Promise<unknown>[] = [];
  if (dispatchConnection) {
    const conn = dispatchConnection;
    dispatchConnection = null;
    redisClosers.push(conn.quit().catch(() => conn.disconnect()));
  }
  if (offerExpiryConnection) {
    const conn = offerExpiryConnection;
    offerExpiryConnection = null;
    redisClosers.push(conn.quit().catch(() => conn.disconnect()));
  }

  await Promise.allSettled(redisClosers);
}
