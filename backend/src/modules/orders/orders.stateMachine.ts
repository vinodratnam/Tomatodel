import { OrderStatus, PaymentStatus, UserRole } from '@prisma/client';
import { AppError } from '../../infra/errors';

const ALLOWED_FORWARD_TRANSITIONS: Record<OrderStatus, OrderStatus | null> = {
  [OrderStatus.PLACED]: OrderStatus.ACCEPTED,
  [OrderStatus.ACCEPTED]: OrderStatus.READY,
  [OrderStatus.READY]: OrderStatus.PICKED_UP,
  [OrderStatus.PICKED_UP]: OrderStatus.DELIVERED,
  [OrderStatus.DELIVERED]: null,
  [OrderStatus.CANCELLED]: null,
};

const CANCELLATION_ALLOWED_ROLES: Record<OrderStatus, ReadonlyArray<UserRole>> = {
  [OrderStatus.PLACED]: [UserRole.CUSTOMER, UserRole.RESTAURANT, UserRole.ADMIN],
  [OrderStatus.ACCEPTED]: [UserRole.CUSTOMER, UserRole.RESTAURANT, UserRole.ADMIN],
  [OrderStatus.READY]: [UserRole.RESTAURANT, UserRole.ADMIN],
  [OrderStatus.PICKED_UP]: [UserRole.ADMIN],
  [OrderStatus.DELIVERED]: [],
  [OrderStatus.CANCELLED]: [],
};

export interface TransitionContext {
  fromStatus: OrderStatus;
  toStatus: OrderStatus;
  paymentStatus: PaymentStatus;
  actorRole: UserRole;
  isOrderCustomer: boolean;
  isOrderRestaurant: boolean;
  isAssignedRider: boolean;
}

/**
 * Pure domain validator enforcing:
 * 1. Exact legal lifecycle transitions (PLACED -> ACCEPTED -> READY -> PICKED_UP -> DELIVERED)
 * 2. Payment gate before ACCEPTED
 * 3. Role-based cancellation permissions
 * 4. Actor ownership rules for each transition
 */
export function assertLegalOrderTransition(ctx: TransitionContext): void {
  const { fromStatus, toStatus, paymentStatus, actorRole } = ctx;

  if (fromStatus === OrderStatus.DELIVERED || fromStatus === OrderStatus.CANCELLED) {
    throw new AppError(
      409,
      'INVALID_STATE_TRANSITION',
      `Order in terminal state ${fromStatus} cannot transition to ${toStatus}`
    );
  }

  if (toStatus === OrderStatus.CANCELLED) {
    const allowedRoles = CANCELLATION_ALLOWED_ROLES[fromStatus];
    if (!allowedRoles.includes(actorRole)) {
      throw new AppError(
        403,
        'FORBIDDEN',
        `Role ${actorRole} is not permitted to cancel an order in state ${fromStatus}`
      );
    }

    if (actorRole === UserRole.CUSTOMER && !ctx.isOrderCustomer) {
      throw new AppError(403, 'FORBIDDEN', 'Customers can only cancel their own orders');
    }
    if (actorRole === UserRole.RESTAURANT && !ctx.isOrderRestaurant) {
      throw new AppError(403, 'FORBIDDEN', 'Restaurants can only cancel their own orders');
    }
    return;
  }

  const expectedNext = ALLOWED_FORWARD_TRANSITIONS[fromStatus];
  if (expectedNext !== toStatus) {
    throw new AppError(
      409,
      'INVALID_STATE_TRANSITION',
      `Illegal order transition from ${fromStatus} to ${toStatus}`
    );
  }

  if (toStatus === OrderStatus.ACCEPTED) {
    if (actorRole !== UserRole.RESTAURANT && actorRole !== UserRole.ADMIN) {
      throw new AppError(403, 'FORBIDDEN', 'Only the restaurant or admin can accept an order');
    }
    if (actorRole === UserRole.RESTAURANT && !ctx.isOrderRestaurant) {
      throw new AppError(403, 'FORBIDDEN', 'Restaurants can only accept their own orders');
    }
    if (paymentStatus !== PaymentStatus.PAID) {
      throw new AppError(
        409,
        'PAYMENT_REQUIRED',
        'Order cannot be accepted until payment succeeds'
      );
    }
    return;
  }

  if (toStatus === OrderStatus.READY) {
    if (actorRole !== UserRole.RESTAURANT && actorRole !== UserRole.ADMIN) {
      throw new AppError(403, 'FORBIDDEN', 'Only the restaurant or admin can mark an order READY');
    }
    if (actorRole === UserRole.RESTAURANT && !ctx.isOrderRestaurant) {
      throw new AppError(403, 'FORBIDDEN', 'Restaurants can only update their own orders');
    }
    return;
  }

  if (toStatus === OrderStatus.PICKED_UP || toStatus === OrderStatus.DELIVERED) {
    if (actorRole !== UserRole.RIDER && actorRole !== UserRole.ADMIN) {
      throw new AppError(
        403,
        'FORBIDDEN',
        `Only the assigned rider or admin can mark an order ${toStatus}`
      );
    }
    if (actorRole === UserRole.RIDER && !ctx.isAssignedRider) {
      throw new AppError(403, 'FORBIDDEN', 'Only the assigned rider can update this order');
    }
  }
}
