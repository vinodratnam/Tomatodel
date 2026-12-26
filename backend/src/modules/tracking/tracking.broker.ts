import Redis from 'ioredis';
import { getEnv } from '../../config/env';
import { TrackingEventPayload } from '../../infra/events';
import { logger } from '../../infra/logger';
import { REDIS_KEYS } from '../../infra/redis';

export type TrackingMessageListener = (event: TrackingEventPayload) => void;

const channelSubscribers = new Map<string, Set<TrackingMessageListener>>();
let subscriberClient: Redis | null = null;

export function formatSseFrame(event: TrackingEventPayload): string {
  return `id: ${event.id}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

function getSubscriber(): Redis {
  if (!subscriberClient) {
    const env = getEnv();
    // Pub/Sub subscriber connections must disable enableReadyCheck so ioredis does not send INFO in subscribed mode.
    subscriberClient = new Redis(env.REDIS_URL, {
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
    });
    subscriberClient.on('error', (err) => {
      logger.error({ err }, 'Tracking Redis subscriber error');
    });
    subscriberClient.on('message', (channel: string, message: string) => {
      const listeners = channelSubscribers.get(channel);
      if (!listeners || listeners.size === 0) {
        return;
      }

      let parsed: TrackingEventPayload;
      try {
        parsed = JSON.parse(message) as TrackingEventPayload;
      } catch (err) {
        logger.warn({ err, channel }, 'Failed to parse tracking Pub/Sub message');
        return;
      }

      for (const listener of listeners) {
        try {
          listener(parsed);
        } catch (err) {
          logger.warn({ err, channel }, 'Tracking listener callback error');
        }
      }
    });
  }
  return subscriberClient;
}

export async function subscribeToOrderTracking(
  orderId: string,
  listener: TrackingMessageListener
): Promise<void> {
  const channel = REDIS_KEYS.trackingChannel(orderId);
  let listeners = channelSubscribers.get(channel);

  if (!listeners) {
    listeners = new Set<TrackingMessageListener>();
    channelSubscribers.set(channel, listeners);
    const sub = getSubscriber();
    await sub.subscribe(channel);
  }

  listeners.add(listener);
}

export async function unsubscribeFromOrderTracking(
  orderId: string,
  listener: TrackingMessageListener
): Promise<void> {
  const channel = REDIS_KEYS.trackingChannel(orderId);
  const listeners = channelSubscribers.get(channel);
  if (!listeners) {
    return;
  }

  listeners.delete(listener);
  if (listeners.size === 0) {
    channelSubscribers.delete(channel);
    if (subscriberClient) {
      await subscriberClient.unsubscribe(channel).catch((err) => {
        logger.warn({ err, channel }, 'Failed to unsubscribe tracking channel');
      });
    }
  }
}

export async function closeTrackingBroker(): Promise<void> {
  channelSubscribers.clear();
  if (subscriberClient) {
    const conn = subscriberClient;
    subscriberClient = null;
    await conn.quit().catch(() => conn.disconnect());
  }
}
