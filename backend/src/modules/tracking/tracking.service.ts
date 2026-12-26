import { UserRole } from '@prisma/client';
import { getEnv } from '../../config/env';
import { getPrisma } from '../../infra/db';
import { AppError } from '../../infra/errors';
import {
  getCurrentTrackingEventSeq,
  publishTrackingEvent,
  TrackingEventPayload,
} from '../../infra/events';
import { getFreshRiderState, getRedis, REDIS_KEYS } from '../../infra/redis';
import { AuthContext } from '../../types/express';
import { calculateOrderEta } from './tracking.eta';

export async function authorizeOrderTracking(
  auth: AuthContext,
  orderId: string
): Promise<void> {
  const prisma = getPrisma();
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: { id: true, customerId: true },
  });

  if (!order) {
    throw new AppError(404, 'NOT_FOUND', 'Order not found');
  }

  const isAdmin = auth.role === UserRole.ADMIN;
  const isOwnerCustomer = auth.role === UserRole.CUSTOMER && auth.customerId === order.customerId;
  if (!isAdmin && !isOwnerCustomer) {
    throw new AppError(403, 'FORBIDDEN', 'You are not authorized to track this order');
  }
}

export async function buildOrderTrackingSnapshot(
  auth: AuthContext,
  orderId: string
): Promise<TrackingEventPayload> {
  const prisma = getPrisma();
  const env = getEnv();

  // Capture watermark BEFORE querying PostgreSQL/Redis so events arriving during snapshot
  // creation have seq > watermark and are never silently dropped by the buffer filter.
  const seqId = await getCurrentTrackingEventSeq();

  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: {
      id: true,
      customerId: true,
      assignedRiderId: true,
      status: true,
      dispatchStatus: true,
      dropoffLat: true,
      dropoffLng: true,
      restaurant: { select: { lat: true, lng: true } },
    },
  });

  if (!order) {
    throw new AppError(404, 'NOT_FOUND', 'Order not found');
  }

  const isAdmin = auth.role === UserRole.ADMIN;
  const isOwnerCustomer = auth.role === UserRole.CUSTOMER && auth.customerId === order.customerId;
  if (!isAdmin && !isOwnerCustomer) {
    throw new AppError(403, 'FORBIDDEN', 'You are not authorized to track this order');
  }

  const riderState = order.assignedRiderId
    ? await getFreshRiderState(order.assignedRiderId, env.RIDER_LOCATION_TTL_SECONDS)
    : null;

  const eta = calculateOrderEta({
    orderStatus: order.status,
    hasAssignedRider: order.assignedRiderId !== null,
    riderLocation: riderState
      ? { lat: riderState.lat, lng: riderState.lng, speed: riderState.speed }
      : null,
    restaurantLocation: { lat: order.restaurant.lat, lng: order.restaurant.lng },
    dropoffLocation: { lat: order.dropoffLat, lng: order.dropoffLng },
  });

  return {
    id: seqId,
    type: 'snapshot',
    orderId: order.id,
    timestamp: new Date().toISOString(),
    data: {
      orderId: order.id,
      status: order.status,
      dispatchStatus: order.dispatchStatus,
      assignedRiderId: order.assignedRiderId,
      rider: riderState
        ? {
            lat: riderState.lat,
            lng: riderState.lng,
            ...(riderState.heading !== undefined ? { heading: riderState.heading } : {}),
            ...(riderState.speed !== undefined ? { speed: riderState.speed } : {}),
            lastSeenAt: new Date(riderState.ts).toISOString(),
          }
        : null,
      etaSeconds: eta.etaSeconds,
      estimatedDeliveryAt: eta.estimatedDeliveryAt,
      etaStatus: eta.etaStatus,
      distanceKm: eta.distanceKm,
    },
  };
}

/**
 * Rebuilds all `rider:active_orders:<riderId>` Redis Sets from authoritative active
 * PostgreSQL order_assignments (used on worker startup and Redis restart recovery).
 */
export async function reconcileActiveOrderSets(): Promise<{ riders: number; assignments: number }> {
  const prisma = getPrisma();
  const redis = getRedis();

  const activeAssignments = await prisma.orderAssignment.findMany({
    where: { active: true },
    select: { riderId: true, orderId: true },
  });

  const byRider = new Map<string, string[]>();
  for (const row of activeAssignments) {
    const list = byRider.get(row.riderId) ?? [];
    list.push(row.orderId);
    byRider.set(row.riderId, list);
  }

  // Delete stale sets before repopulating to keep Redis strictly consistent with DB.
  const existingKeys = await redis.keys('rider:active_orders:*');
  const pipeline = redis.pipeline();
  for (const key of existingKeys) {
    pipeline.del(key);
  }
  for (const [riderId, orderIds] of byRider.entries()) {
    pipeline.sadd(REDIS_KEYS.riderActiveOrders(riderId), ...orderIds);
  }
  if (existingKeys.length > 0 || byRider.size > 0) {
    await pipeline.exec();
  }

  return { riders: byRider.size, assignments: activeAssignments.length };
}

/**
 * Publishes transient rider location updates with distinct per-order ETA directly via Redis Pub/Sub.
 * Uses `rider:active_orders:<riderId>` for fast fanout; falls back to PostgreSQL if the set is empty
 * (e.g., immediately after a Redis restart before reconciliation ran).
 */
export async function publishLocationUpdatesForRider(
  riderId: string,
  location: { lat: number; lng: number; heading?: number; speed?: number; recordedAt: string }
): Promise<void> {
  const redis = getRedis();
  const prisma = getPrisma();

  let orderIds = await redis.smembers(REDIS_KEYS.riderActiveOrders(riderId));

  // If Redis set is empty, verify against PostgreSQL so active orders are never silently dropped.
  if (orderIds.length === 0) {
    const dbAssignments = await prisma.orderAssignment.findMany({
      where: { riderId, active: true },
      select: { orderId: true },
    });
    if (dbAssignments.length === 0) {
      return;
    }
    orderIds = dbAssignments.map((a) => a.orderId);
    await redis.sadd(REDIS_KEYS.riderActiveOrders(riderId), ...orderIds);
  }

  const orders = await prisma.order.findMany({
    where: { id: { in: orderIds } },
    select: {
      id: true,
      status: true,
      assignedRiderId: true,
      dropoffLat: true,
      dropoffLng: true,
      restaurant: { select: { lat: true, lng: true } },
    },
  });

  await Promise.all(
    orders.map((order) => {
      const eta = calculateOrderEta({
        orderStatus: order.status,
        hasAssignedRider: order.assignedRiderId !== null,
        riderLocation: {
          lat: location.lat,
          lng: location.lng,
          speed: location.speed,
        },
        restaurantLocation: { lat: order.restaurant.lat, lng: order.restaurant.lng },
        dropoffLocation: { lat: order.dropoffLat, lng: order.dropoffLng },
      });

      return publishTrackingEvent({
        type: 'location',
        orderId: order.id,
        timestamp: location.recordedAt,
        data: {
          riderId,
          lat: location.lat,
          lng: location.lng,
          ...(location.heading !== undefined ? { heading: location.heading } : {}),
          ...(location.speed !== undefined ? { speed: location.speed } : {}),
          etaSeconds: eta.etaSeconds,
          estimatedDeliveryAt: eta.estimatedDeliveryAt,
          etaStatus: eta.etaStatus,
          distanceKm: eta.distanceKm,
        },
      });
    })
  );
}
