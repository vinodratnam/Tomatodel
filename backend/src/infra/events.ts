import { getRedis, REDIS_KEYS } from './redis';

export type TrackingEventType = 'snapshot' | 'status' | 'location' | 'eta';

export interface TrackingEventPayload {
  id: string;
  type: TrackingEventType;
  orderId: string;
  timestamp: string;
  data: Record<string, unknown>;
}

/**
 * Publishes a tracking event with a globally increasing Redis INCR sequence ID
 * so SSE clients see consistent monotonic IDs across multiple API and worker processes.
 */
export async function publishTrackingEvent(
  event: Omit<TrackingEventPayload, 'id'>
): Promise<TrackingEventPayload> {
  const redis = getRedis();
  const seq = await redis.incr(REDIS_KEYS.trackingEventSeq);
  const payload: TrackingEventPayload = {
    id: String(seq),
    ...event,
  };
  await redis.publish(REDIS_KEYS.trackingChannel(event.orderId), JSON.stringify(payload));
  return payload;
}

export async function getCurrentTrackingEventSeq(): Promise<string> {
  const redis = getRedis();
  const val = await redis.get(REDIS_KEYS.trackingEventSeq);
  return val ?? '0';
}
