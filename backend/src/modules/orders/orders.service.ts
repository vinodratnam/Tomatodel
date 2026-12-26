import crypto from 'crypto';
import {
  DispatchStatus,
  Order,
  OrderItem,
  OrderStatus,
  OrderStatusHistory,
  OutboxStatus,
  PaymentStatus,
  Prisma,
  UserRole,
} from '@prisma/client';
import { getPrisma } from '../../infra/db';
import { AppError } from '../../infra/errors';
import { OUTBOX_EVENT_TYPES } from '../../infra/outbox';
import { AuthContext } from '../../types/express';
import { CreateOrderInput, ListOrdersQuery, UpdateOrderStatusInput } from './orders.schema';
import { assertLegalOrderTransition } from './orders.stateMachine';
import { OrderResponse } from './orders.types';

function formatOrder(
  order: Order,
  statusHistory?: OrderStatusHistory[],
  items?: OrderItem[]
): OrderResponse {
  return {
    id: order.id,
    customerId: order.customerId,
    restaurantId: order.restaurantId,
    assignedRiderId: order.assignedRiderId,
    status: order.status,
    dispatchStatus: order.dispatchStatus,
    dispatchAttempts: order.dispatchAttempts,
    paymentStatus: order.paymentStatus,
    total: Number(order.total),
    dropoffLat: order.dropoffLat,
    dropoffLng: order.dropoffLng,
    estimatedDeliveryAt: order.estimatedDeliveryAt,
    placedAt: order.placedAt,
    acceptedAt: order.acceptedAt,
    readyAt: order.readyAt,
    pickedUpAt: order.pickedUpAt,
    deliveredAt: order.deliveredAt,
    cancelledAt: order.cancelledAt,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    ...(items
      ? {
          items: items.map((item) => ({
            id: item.id,
            menuItemId: item.menuItemId,
            itemName: item.itemName,
            unitPrice: Number(item.unitPrice),
            quantity: item.quantity,
            lineTotal: Number(item.lineTotal),
          })),
        }
      : {}),
    ...(statusHistory
      ? {
          statusHistory: statusHistory.map((h) => ({
            id: h.id,
            fromStatus: h.fromStatus,
            toStatus: h.toStatus,
            actorId: h.actorId,
            actorRole: h.actorRole,
            reason: h.reason,
            createdAt: h.createdAt,
          })),
        }
      : {}),
  };
}

function aggregateItems(
  items: NonNullable<CreateOrderInput['items']>
): Array<{ menuItemId: string; quantity: number }> {
  const byId = new Map<string, number>();
  for (const item of items) {
    const nextQty = (byId.get(item.menuItemId) ?? 0) + item.quantity;
    if (nextQty > 50) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Combined quantity cannot exceed 50 per item');
    }
    byId.set(item.menuItemId, nextQty);
  }
  return Array.from(byId.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([menuItemId, quantity]) => ({ menuItemId, quantity }));
}

/**
 * Produces a deterministic SHA-256 hash of the canonicalized order creation payload
 * so idempotency comparisons ignore JSON key order, item order, and trailing decimal zeroes.
 */
export function computeOrderRequestHash(input: CreateOrderInput): string {
  const hasItems = input.items !== undefined && input.items.length > 0;
  const canonicalPayload: Record<string, unknown> = {
    dropoffLat: Number(input.dropoffLat),
    dropoffLng: Number(input.dropoffLng),
    restaurantId: input.restaurantId,
  };

  if (hasItems) {
    canonicalPayload.items = aggregateItems(input.items!);
    if (input.total !== undefined) {
      canonicalPayload.total = Number(input.total.toFixed(2));
    }
  } else {
    canonicalPayload.total = Number((input.total ?? 0).toFixed(2));
  }

  return crypto.createHash('sha256').update(JSON.stringify(canonicalPayload)).digest('hex');
}

function resolveIdempotentOrder(
  existing: Order & { items?: OrderItem[] },
  requestHash: string
): OrderResponse {
  if (existing.requestHash !== requestHash) {
    throw new AppError(
      409,
      'IDEMPOTENCY_CONFLICT',
      'Idempotency-Key was already used with a different request payload'
    );
  }
  return formatOrder(existing, undefined, existing.items);
}

function isIdempotencyUniqueViolation(err: unknown): boolean {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== 'P2002') {
    return false;
  }
  const target = err.meta?.target;
  if (Array.isArray(target)) {
    return target.includes('customer_id') && target.includes('idempotency_key');
  }
  if (typeof target === 'string') {
    return (
      target.includes('orders_customer_id_idempotency_key_key') ||
      (target.includes('customer_id') && target.includes('idempotency_key'))
    );
  }
  return false;
}

export async function createOrder(
  auth: AuthContext,
  idempotencyKey: string,
  input: CreateOrderInput
): Promise<{ order: OrderResponse; duplicate: boolean }> {
  if (!auth.customerId) {
    throw new AppError(403, 'FORBIDDEN', 'Customer profile is required to place an order');
  }

  const trimmedKey = idempotencyKey.trim();
  if (!trimmedKey) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Idempotency-Key header is required');
  }

  const prisma = getPrisma();
  const requestHash = computeOrderRequestHash(input);
  const customerId = auth.customerId;

  // Fast-path check for already-processed idempotent requests.
  const preExisting = await prisma.order.findUnique({
    where: {
      customer_idempotency_key: {
        customerId,
        idempotencyKey: trimmedKey,
      },
    },
    include: {
      items: { orderBy: { createdAt: 'asc' } },
    },
  });
  if (preExisting) {
    return { order: resolveIdempotentOrder(preExisting, requestHash), duplicate: true };
  }

  const restaurant = await prisma.restaurant.findUnique({
    where: { id: input.restaurantId },
    select: { id: true },
  });
  if (!restaurant) {
    throw new AppError(404, 'NOT_FOUND', 'Restaurant not found');
  }

  const hasItems = input.items !== undefined && input.items.length > 0;
  const aggregatedItems = hasItems ? aggregateItems(input.items!) : [];

  try {
    const created = await prisma.$transaction(async (tx) => {
      let computedTotal: Prisma.Decimal;
      const itemSnapshots: Array<{
        menuItemId: string;
        itemName: string;
        unitPrice: Prisma.Decimal;
        quantity: number;
        lineTotal: Prisma.Decimal;
      }> = [];

      if (hasItems) {
        const menuItemIds = aggregatedItems.map((i) => i.menuItemId);
        const menuRows = await tx.menuItem.findMany({
          where: { id: { in: menuItemIds } },
        });
        const menuById = new Map(menuRows.map((m) => [m.id, m]));

        computedTotal = new Prisma.Decimal(0);
        for (const entry of aggregatedItems) {
          const menuItem = menuById.get(entry.menuItemId);
          if (!menuItem) {
            throw new AppError(404, 'NOT_FOUND', `Menu item ${entry.menuItemId} not found`);
          }
          if (menuItem.restaurantId !== input.restaurantId) {
            throw new AppError(
              400,
              'VALIDATION_ERROR',
              `Menu item "${menuItem.name}" does not belong to the selected restaurant`
            );
          }
          if (!menuItem.isAvailable) {
            throw new AppError(
              409,
              'CONFLICT',
              `Menu item "${menuItem.name}" is currently unavailable`
            );
          }

          const unitPrice = new Prisma.Decimal(menuItem.price);
          const lineTotal = unitPrice.mul(entry.quantity);
          computedTotal = computedTotal.add(lineTotal);

          itemSnapshots.push({
            menuItemId: menuItem.id,
            itemName: menuItem.name,
            unitPrice,
            quantity: entry.quantity,
            lineTotal,
          });
        }

        // If client also supplied a total, reject any manipulated or stale mismatch strictly via Decimal.
        if (input.total !== undefined) {
          const submittedTotal = new Prisma.Decimal(input.total.toFixed(2));
          if (!submittedTotal.equals(computedTotal)) {
            throw new AppError(
              400,
              'VALIDATION_ERROR',
              'Submitted order total does not match calculated menu total'
            );
          }
        }
      } else {
        computedTotal = new Prisma.Decimal(input.total!.toFixed(2));
      }

      const order = await tx.order.create({
        data: {
          customerId,
          restaurantId: input.restaurantId,
          status: OrderStatus.PLACED,
          dispatchStatus: DispatchStatus.IDLE,
          paymentStatus: PaymentStatus.PENDING,
          total: computedTotal,
          dropoffLat: input.dropoffLat,
          dropoffLng: input.dropoffLng,
          idempotencyKey: trimmedKey,
          requestHash,
          ...(itemSnapshots.length > 0
            ? {
                items: {
                  create: itemSnapshots,
                },
              }
            : {}),
        },
        include: {
          items: { orderBy: { createdAt: 'asc' } },
        },
      });

      // Initialize the 1:1 pending payment record atomically with the order.
      await tx.payment.create({
        data: {
          orderId: order.id,
          amount: order.total,
          status: PaymentStatus.PENDING,
        },
      });

      await tx.orderStatusHistory.create({
        data: {
          orderId: order.id,
          fromStatus: null,
          toStatus: OrderStatus.PLACED,
          actorId: auth.userId,
          actorRole: auth.role,
          reason: 'Order placed',
        },
      });

      return order;
    });

    return { order: formatOrder(created, undefined, created.items), duplicate: false };
  } catch (err) {
    // Handle concurrent duplicate insert race strictly on UNIQUE (customer_id, idempotency_key).
    if (isIdempotencyUniqueViolation(err)) {
      const raced = await prisma.order.findUnique({
        where: {
          customer_idempotency_key: {
            customerId,
            idempotencyKey: trimmedKey,
          },
        },
        include: {
          items: { orderBy: { createdAt: 'asc' } },
        },
      });
      if (raced) {
        return { order: resolveIdempotentOrder(raced, requestHash), duplicate: true };
      }
    }
    throw err;
  }
}

export async function listOrders(
  auth: AuthContext,
  query: ListOrdersQuery
): Promise<{ orders: OrderResponse[]; total: number; limit: number; offset: number }> {
  const prisma = getPrisma();

  let where: Prisma.OrderWhereInput;
  if (auth.role === UserRole.ADMIN) {
    where = {};
  } else if (auth.role === UserRole.CUSTOMER && auth.customerId) {
    where = { customerId: auth.customerId };
  } else if (auth.role === UserRole.RESTAURANT && auth.restaurantId) {
    where = { restaurantId: auth.restaurantId };
  } else {
    throw new AppError(403, 'FORBIDDEN', 'Only customers, restaurants, or admins can list orders');
  }

  if (query.status) {
    where = { ...where, status: query.status };
  }

  const [rows, total] = await Promise.all([
    prisma.order.findMany({
      where,
      include: {
        items: { orderBy: { createdAt: 'asc' } },
        statusHistory: { orderBy: { createdAt: 'asc' } },
      },
      orderBy: { createdAt: 'desc' },
      take: query.limit,
      skip: query.offset,
    }),
    prisma.order.count({ where }),
  ]);

  return {
    orders: rows.map((row) => formatOrder(row, row.statusHistory, row.items)),
    total,
    limit: query.limit,
    offset: query.offset,
  };
}

export async function getOrderById(auth: AuthContext, orderId: string): Promise<OrderResponse> {
  const prisma = getPrisma();
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: {
      items: {
        orderBy: { createdAt: 'asc' },
      },
      statusHistory: {
        orderBy: { createdAt: 'asc' },
      },
    },
  });

  if (!order) {
    throw new AppError(404, 'NOT_FOUND', 'Order not found');
  }

  const isAdmin = auth.role === UserRole.ADMIN;
  const isOwnerCustomer = auth.role === UserRole.CUSTOMER && auth.customerId === order.customerId;
  const isOwnerRestaurant =
    auth.role === UserRole.RESTAURANT && auth.restaurantId === order.restaurantId;
  const isAssignedRider =
    auth.role === UserRole.RIDER &&
    order.assignedRiderId !== null &&
    auth.riderId === order.assignedRiderId;

  if (!isAdmin && !isOwnerCustomer && !isOwnerRestaurant && !isAssignedRider) {
    throw new AppError(403, 'FORBIDDEN', 'You are not authorized to view this order');
  }

  return formatOrder(order, order.statusHistory, order.items);
}

interface LockedOrderRow {
  id: string;
  customer_id: string;
  restaurant_id: string;
  assigned_rider_id: string | null;
  status: OrderStatus;
  dispatch_status: DispatchStatus;
  payment_status: PaymentStatus;
}

interface LockedOfferRow {
  id: string;
  rider_id: string;
}

interface LockedAssignmentRow {
  id: string;
  rider_id: string;
}

export async function updateOrderStatus(
  auth: AuthContext,
  orderId: string,
  input: UpdateOrderStatusInput
): Promise<OrderResponse> {
  const prisma = getPrisma();

  const updated = await prisma.$transaction(async (tx) => {
    // Canonical lock order step 1: orders
    const lockedOrders = await tx.$queryRaw<LockedOrderRow[]>`
      SELECT id, customer_id, restaurant_id, assigned_rider_id, status, dispatch_status, payment_status
      FROM orders
      WHERE id = ${orderId}::uuid
      FOR UPDATE
    `;

    if (lockedOrders.length === 0) {
      throw new AppError(404, 'NOT_FOUND', 'Order not found');
    }

    const lockedOrder = lockedOrders[0];

    assertLegalOrderTransition({
      fromStatus: lockedOrder.status,
      toStatus: input.status,
      paymentStatus: lockedOrder.payment_status,
      actorRole: auth.role,
      isOrderCustomer: auth.customerId === lockedOrder.customer_id,
      isOrderRestaurant: auth.restaurantId === lockedOrder.restaurant_id,
      isAssignedRider:
        lockedOrder.assigned_rider_id !== null &&
        auth.riderId === lockedOrder.assigned_rider_id,
    });

    const now = new Date();
    const orderUpdateData: Prisma.OrderUpdateInput = {
      status: input.status,
    };

    if (input.status === OrderStatus.ACCEPTED) {
      orderUpdateData.acceptedAt = now;
    } else if (input.status === OrderStatus.READY) {
      orderUpdateData.readyAt = now;
      orderUpdateData.dispatchStatus = DispatchStatus.SEARCHING;

      // Transactional Outbox Pattern: persist ORDER_READY atomically in the same DB transaction.
      await tx.outboxEvent.create({
        data: {
          eventType: OUTBOX_EVENT_TYPES.ORDER_READY,
          aggregateId: orderId,
          payload: { orderId, attempt: 1, expectedSearchRetry: 0 },
          status: OutboxStatus.PENDING,
        },
      });
    } else if (input.status === OrderStatus.PICKED_UP) {
      orderUpdateData.pickedUpAt = now;
    } else if (input.status === OrderStatus.DELIVERED) {
      orderUpdateData.deliveredAt = now;

      // Canonical lock order step 3: active order_assignments
      const activeAssignments = await tx.$queryRaw<LockedAssignmentRow[]>`
        SELECT id, rider_id
        FROM order_assignments
        WHERE order_id = ${orderId}::uuid AND active = true
        ORDER BY id ASC
        FOR UPDATE
      `;

      if (activeAssignments.length > 0) {
        const riderIds = Array.from(new Set(activeAssignments.map((a) => a.rider_id))).sort();
        // Canonical lock order step 4: riders (sorted by id ASC)
        await tx.$queryRaw`
          SELECT id FROM riders WHERE id = ANY(${riderIds}::uuid[]) ORDER BY id ASC FOR UPDATE
        `;

        for (const assignment of activeAssignments) {
          const deactivated = await tx.$executeRaw`
            UPDATE order_assignments
            SET active = false, released_at = NOW()
            WHERE id = ${assignment.id}::uuid AND active = true
          `;
          if (deactivated === 1) {
            await tx.$executeRaw`
              UPDATE riders
              SET active_assignments_count = active_assignments_count - 1, updated_at = NOW()
              WHERE id = ${assignment.rider_id}::uuid AND active_assignments_count > 0
            `;
          }
        }
      }
    } else if (input.status === OrderStatus.CANCELLED) {
      orderUpdateData.cancelledAt = now;
      orderUpdateData.dispatchStatus = DispatchStatus.CANCELLED;

      // Canonical lock order step 2: pending dispatch_offers
      const pendingOffers = await tx.$queryRaw<LockedOfferRow[]>`
        SELECT id, rider_id
        FROM dispatch_offers
        WHERE order_id = ${orderId}::uuid AND status = 'PENDING'
        ORDER BY id ASC
        FOR UPDATE
      `;

      // Canonical lock order step 3: active order_assignments
      const activeAssignments = await tx.$queryRaw<LockedAssignmentRow[]>`
        SELECT id, rider_id
        FROM order_assignments
        WHERE order_id = ${orderId}::uuid AND active = true
        ORDER BY id ASC
        FOR UPDATE
      `;

      const riderIds = Array.from(
        new Set([
          ...pendingOffers.map((o) => o.rider_id),
          ...activeAssignments.map((a) => a.rider_id),
        ])
      ).sort();

      if (riderIds.length > 0) {
        // Canonical lock order step 4: riders (sorted by id ASC)
        await tx.$queryRaw`
          SELECT id FROM riders WHERE id = ANY(${riderIds}::uuid[]) ORDER BY id ASC FOR UPDATE
        `;
      }

      for (const offer of pendingOffers) {
        const cancelled = await tx.$executeRaw`
          UPDATE dispatch_offers
          SET status = 'CANCELLED', responded_at = NOW()
          WHERE id = ${offer.id}::uuid AND status = 'PENDING'
        `;
        if (cancelled === 1) {
          await tx.$executeRaw`
            UPDATE riders
            SET reserved_count = reserved_count - 1, updated_at = NOW()
            WHERE id = ${offer.rider_id}::uuid AND reserved_count > 0
          `;
        }
      }

      for (const assignment of activeAssignments) {
        const deactivated = await tx.$executeRaw`
          UPDATE order_assignments
          SET active = false, released_at = NOW()
          WHERE id = ${assignment.id}::uuid AND active = true
        `;
        if (deactivated === 1) {
          await tx.$executeRaw`
            UPDATE riders
            SET active_assignments_count = active_assignments_count - 1, updated_at = NOW()
            WHERE id = ${assignment.rider_id}::uuid AND active_assignments_count > 0
          `;
        }
      }
    }

    const updatedOrder = await tx.order.update({
      where: { id: orderId },
      data: orderUpdateData,
    });

    // Durable tracking status / deactivation events via Transactional Outbox.
    const isTerminal =
      input.status === OrderStatus.DELIVERED || input.status === OrderStatus.CANCELLED;
    await tx.outboxEvent.create({
      data: {
        eventType: isTerminal
          ? OUTBOX_EVENT_TYPES.TRACKING_ORDER_DEACTIVATED
          : OUTBOX_EVENT_TYPES.TRACKING_STATUS_CHANGED,
        aggregateId: orderId,
        payload: {
          orderId,
          ...(lockedOrder.assigned_rider_id ? { riderId: lockedOrder.assigned_rider_id } : {}),
          status: updatedOrder.status,
          dispatchStatus: updatedOrder.dispatchStatus,
        },
        status: OutboxStatus.PENDING,
      },
    });

    await tx.orderStatusHistory.create({
      data: {
        orderId,
        fromStatus: lockedOrder.status,
        toStatus: input.status,
        actorId: auth.userId,
        actorRole: auth.role,
        reason: input.reason ?? null,
      },
    });

    const history = await tx.orderStatusHistory.findMany({
      where: { orderId },
      orderBy: { createdAt: 'asc' },
    });

    return { order: updatedOrder, history };
  });

  // Durable status & tracking updates are delivered reliably via the transactional outbox relay.
  return formatOrder(updated.order, updated.history);
}
