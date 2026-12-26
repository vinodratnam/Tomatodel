import { DispatchStatus, OrderStatus, PaymentStatus, UserRole } from '@prisma/client';
import { getEnv } from '../../config/env';
import { getPrisma } from '../../infra/db';
import { AppError } from '../../infra/errors';
import { getFreshRiderState } from '../../infra/redis';
import { AuthContext } from '../../types/express';
import { calculateOrderEta } from '../tracking/tracking.eta';
import {
  DelayClassification,
  DelayClassificationToolOutput,
  OrderStatusToolOutput,
  OrderTimelineToolOutput,
  RiderLocationToolOutput,
  SupportGroundedData,
  SupportToolName,
} from './support.types';

const MS_PER_MINUTE = 60_000;
const RESTAURANT_ACCEPT_THRESHOLD_MIN = 5;
const RESTAURANT_PREP_THRESHOLD_MIN = 20;
const RIDER_EN_ROUTE_THRESHOLD_MIN = 35;

export const ALLOWED_SUPPORT_TOOLS: ReadonlyArray<SupportToolName> = [
  'get_order_status',
  'get_rider_location',
  'get_order_timeline',
  'classify_delay',
];

export async function authorizeSupportOrder(auth: AuthContext, orderId: string): Promise<void> {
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
    throw new AppError(403, 'FORBIDDEN', 'You are not authorized to access support for this order');
  }
}

/**
 * Deterministic operational delay classifier strictly following the approved precedence:
 * 1. ORDER_CANCELLED
 * 2. ORDER_DELIVERED
 * 3. PAYMENT_PENDING
 * 4. RESTAURANT_ACCEPT_DELAY / RESTAURANT_PREP_DELAY
 * 5. DISPATCH_NO_RIDER_UNASSIGNED / DISPATCH_SEARCHING
 * 6. RIDER_OFFLINE_OR_STALE
 * 7. RIDER_EN_ROUTE_DELAY
 * 8. ON_TIME
 */
export function classifyOrderDelayDeterministic(params: {
  status: OrderStatus;
  dispatchStatus: DispatchStatus;
  paymentStatus: PaymentStatus;
  hasAssignedRider: boolean;
  riderOnline: boolean;
  placedAt: Date;
  acceptedAt: Date | null;
  readyAt: Date | null;
  pickedUpAt: Date | null;
  deliveredAt: Date | null;
  cancelledAt: Date | null;
  nowMs?: number;
}): DelayClassificationToolOutput {
  const nowMs = params.nowMs ?? Date.now();
  const minsSince = (dt: Date | null) =>
    dt ? Math.max(0, Math.round((nowMs - dt.getTime()) / MS_PER_MINUTE)) : 0;

  let classification: DelayClassification = 'ON_TIME';
  let elapsedMinutesInStage = 0;
  let reason = 'Order is progressing normally within expected timeframes.';

  // 1. Cancelled
  if (params.status === OrderStatus.CANCELLED) {
    return {
      classification: 'ORDER_CANCELLED',
      elapsedMinutesInStage: minsSince(params.cancelledAt ?? params.placedAt),
      reason: 'This order has been cancelled.',
    };
  }

  // 2. Delivered
  if (params.status === OrderStatus.DELIVERED) {
    return {
      classification: 'ORDER_DELIVERED',
      elapsedMinutesInStage: minsSince(params.deliveredAt ?? params.placedAt),
      reason: 'This order has been delivered.',
    };
  }

  // 3. Payment pending
  if (params.paymentStatus !== PaymentStatus.PAID) {
    return {
      classification: 'PAYMENT_PENDING',
      elapsedMinutesInStage: minsSince(params.placedAt),
      reason: `Payment status is currently ${params.paymentStatus}; the restaurant cannot accept the order until payment succeeds.`,
    };
  }

  // 4. Restaurant accept / prep delays
  if (params.status === OrderStatus.PLACED) {
    elapsedMinutesInStage = minsSince(params.placedAt);
    if (elapsedMinutesInStage > RESTAURANT_ACCEPT_THRESHOLD_MIN) {
      classification = 'RESTAURANT_ACCEPT_DELAY';
      reason = `Order has been waiting for restaurant acceptance for ${elapsedMinutesInStage} minutes (threshold: ${RESTAURANT_ACCEPT_THRESHOLD_MIN} min).`;
    } else {
      reason = `Order is placed and waiting for restaurant acceptance (${elapsedMinutesInStage} min elapsed).`;
    }
    return { classification, elapsedMinutesInStage, reason };
  }

  if (params.status === OrderStatus.ACCEPTED) {
    elapsedMinutesInStage = minsSince(params.acceptedAt ?? params.placedAt);
    if (elapsedMinutesInStage > RESTAURANT_PREP_THRESHOLD_MIN) {
      classification = 'RESTAURANT_PREP_DELAY';
      reason = `Restaurant has been preparing this order for ${elapsedMinutesInStage} minutes (threshold: ${RESTAURANT_PREP_THRESHOLD_MIN} min).`;
    } else {
      reason = `Restaurant is preparing this order (${elapsedMinutesInStage} min elapsed).`;
    }
    return { classification, elapsedMinutesInStage, reason };
  }

  // 5. Dispatch searching / unassigned
  if (params.status === OrderStatus.READY) {
    elapsedMinutesInStage = minsSince(params.readyAt ?? params.placedAt);
    if (params.dispatchStatus === DispatchStatus.UNASSIGNED) {
      return {
        classification: 'DISPATCH_NO_RIDER_UNASSIGNED',
        elapsedMinutesInStage,
        reason: 'Order is ready at the restaurant, but no eligible rider could be assigned after dispatch retries.',
      };
    }
    if (
      params.dispatchStatus === DispatchStatus.SEARCHING ||
      params.dispatchStatus === DispatchStatus.OFFERED
    ) {
      return {
        classification: 'DISPATCH_SEARCHING',
        elapsedMinutesInStage,
        reason: `Order is ready and the system is actively matching a nearby rider (${params.dispatchStatus}).`,
      };
    }
  }

  // 6. Assigned rider offline or stale location
  if (params.hasAssignedRider && !params.riderOnline) {
    return {
      classification: 'RIDER_OFFLINE_OR_STALE',
      elapsedMinutesInStage: minsSince(params.pickedUpAt ?? params.readyAt ?? params.placedAt),
      reason: 'An assigned rider has not sent a fresh location update within the last 60 seconds.',
    };
  }

  // 7. Rider en-route delay
  if (params.status === OrderStatus.PICKED_UP) {
    elapsedMinutesInStage = minsSince(params.pickedUpAt ?? params.readyAt ?? params.placedAt);
    if (elapsedMinutesInStage > RIDER_EN_ROUTE_THRESHOLD_MIN) {
      return {
        classification: 'RIDER_EN_ROUTE_DELAY',
        elapsedMinutesInStage,
        reason: `Order has been out for delivery for ${elapsedMinutesInStage} minutes (threshold: ${RIDER_EN_ROUTE_THRESHOLD_MIN} min).`,
      };
    }
    reason = `Rider has picked up your order and is on the way (${elapsedMinutesInStage} min elapsed).`;
    return { classification: 'ON_TIME', elapsedMinutesInStage, reason };
  }

  // 8. Default ON_TIME
  return {
    classification: 'ON_TIME',
    elapsedMinutesInStage: minsSince(params.readyAt ?? params.acceptedAt ?? params.placedAt),
    reason,
  };
}

/**
 * Fetches all authoritative order facts strictly bound to the already-authorized `orderId`.
 */
export async function loadGroundedOrderData(orderId: string): Promise<SupportGroundedData> {
  const prisma = getPrisma();
  const env = getEnv();

  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: {
      id: true,
      status: true,
      dispatchStatus: true,
      paymentStatus: true,
      total: true,
      assignedRiderId: true,
      dropoffLat: true,
      dropoffLng: true,
      placedAt: true,
      acceptedAt: true,
      readyAt: true,
      pickedUpAt: true,
      deliveredAt: true,
      cancelledAt: true,
      restaurant: { select: { lat: true, lng: true } },
      statusHistory: {
        orderBy: { createdAt: 'asc' },
        select: {
          fromStatus: true,
          toStatus: true,
          actorRole: true,
          reason: true,
          createdAt: true,
        },
      },
    },
  });

  if (!order) {
    throw new AppError(404, 'NOT_FOUND', 'Order not found');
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

  const orderOutput: OrderStatusToolOutput = {
    orderId: order.id,
    status: order.status,
    dispatchStatus: order.dispatchStatus,
    paymentStatus: order.paymentStatus,
    total: Number(order.total),
    assignedRiderId: order.assignedRiderId,
    placedAt: order.placedAt.toISOString(),
    acceptedAt: order.acceptedAt?.toISOString() ?? null,
    readyAt: order.readyAt?.toISOString() ?? null,
    pickedUpAt: order.pickedUpAt?.toISOString() ?? null,
    deliveredAt: order.deliveredAt?.toISOString() ?? null,
    cancelledAt: order.cancelledAt?.toISOString() ?? null,
  };

  const locationOutput: RiderLocationToolOutput = {
    hasAssignedRider: order.assignedRiderId !== null,
    riderOnline: riderState !== null,
    location: riderState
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
  };

  const timelineOutput: OrderTimelineToolOutput = {
    events: order.statusHistory.map((h) => ({
      fromStatus: h.fromStatus,
      toStatus: h.toStatus,
      actorRole: h.actorRole,
      reason: h.reason,
      createdAt: h.createdAt.toISOString(),
    })),
  };

  const delayOutput = classifyOrderDelayDeterministic({
    status: order.status,
    dispatchStatus: order.dispatchStatus,
    paymentStatus: order.paymentStatus,
    hasAssignedRider: order.assignedRiderId !== null,
    riderOnline: riderState !== null,
    placedAt: order.placedAt,
    acceptedAt: order.acceptedAt,
    readyAt: order.readyAt,
    pickedUpAt: order.pickedUpAt,
    deliveredAt: order.deliveredAt,
    cancelledAt: order.cancelledAt,
  });

  return {
    order: orderOutput,
    location: locationOutput,
    timeline: timelineOutput,
    delay: delayOutput,
  };
}

/**
 * Executes one of the 4 strictly allow-listed backend tools bound to the server-authorized order data.
 * Any unknown tool name is rejected safely.
 */
export function executeBoundSupportTool(
  toolName: string,
  grounded: SupportGroundedData
): { ok: true; tool: SupportToolName; result: unknown } | { ok: false; error: string } {
  switch (toolName) {
    case 'get_order_status':
      return { ok: true, tool: 'get_order_status', result: grounded.order };
    case 'get_rider_location':
      return { ok: true, tool: 'get_rider_location', result: grounded.location };
    case 'get_order_timeline':
      return { ok: true, tool: 'get_order_timeline', result: grounded.timeline };
    case 'classify_delay':
      return { ok: true, tool: 'classify_delay', result: grounded.delay };
    default:
      return { ok: false, error: `Disallowed or unknown tool: ${toolName}` };
  }
}
