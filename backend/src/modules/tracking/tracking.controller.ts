import { NextFunction, Request, Response } from 'express';
import { AppError } from '../../infra/errors';
import { TrackingEventPayload } from '../../infra/events';
import {
  formatSseFrame,
  subscribeToOrderTracking,
  TrackingMessageListener,
  unsubscribeFromOrderTracking,
} from './tracking.broker';
import { authorizeOrderTracking, buildOrderTrackingSnapshot } from './tracking.service';

const HEARTBEAT_INTERVAL_MS = 15_000;

export async function trackOrderHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    }

    const orderId = req.params.id;

    // 1. Authenticate and authorize BEFORE subscribing or opening SSE headers.
    await authorizeOrderTracking(req.user, orderId);

    // 2. Buffer any Pub/Sub events that arrive while the snapshot is being fetched.
    let snapshotSent = false;
    const pendingEvents: TrackingEventPayload[] = [];
    const listener: TrackingMessageListener = (event) => {
      if (res.writableEnded || res.destroyed) return;
      if (!snapshotSent) {
        pendingEvents.push(event);
        return;
      }
      res.write(formatSseFrame(event));
    };

    // 3. Subscribe to Redis Pub/Sub BEFORE fetching the authoritative snapshot.
    await subscribeToOrderTracking(orderId, listener);

    let cleaned = false;
    let heartbeat: NodeJS.Timeout | null = null;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      if (heartbeat) {
        clearInterval(heartbeat);
        heartbeat = null;
      }
      void unsubscribeFromOrderTracking(orderId, listener);
    };

    req.on('close', cleanup);
    res.on('close', cleanup);

    // 4. Fetch the authoritative snapshot while live events are buffered.
    const snapshot = await buildOrderTrackingSnapshot(req.user, orderId);
    if (cleaned || res.writableEnded || res.destroyed) {
      cleanup();
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    // 5. Send snapshot FIRST, then flush buffered events whose global seq ID is newer.
    res.write(formatSseFrame(snapshot));
    const snapshotSeq = Number(snapshot.id);
    for (const evt of pendingEvents) {
      if (Number(evt.id) > snapshotSeq && !res.writableEnded && !res.destroyed) {
        res.write(formatSseFrame(evt));
      }
    }
    pendingEvents.length = 0;
    snapshotSent = true;

    heartbeat = setInterval(() => {
      if (!res.writableEnded && !res.destroyed) {
        res.write(': keepalive\n\n');
      }
    }, HEARTBEAT_INTERVAL_MS);
  } catch (err) {
    next(err);
  }
}
