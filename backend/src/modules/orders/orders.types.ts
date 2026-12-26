import { DispatchStatus, OrderStatus, PaymentStatus } from '@prisma/client';

export interface OrderItemResponse {
  id: string;
  menuItemId: string | null;
  itemName: string;
  unitPrice: number;
  quantity: number;
  lineTotal: number;
}

export interface OrderStatusHistoryItem {
  id: string;
  fromStatus: OrderStatus | null;
  toStatus: OrderStatus;
  actorId: string | null;
  actorRole: string | null;
  reason: string | null;
  createdAt: Date;
}

export interface OrderResponse {
  id: string;
  customerId: string;
  restaurantId: string;
  assignedRiderId: string | null;
  status: OrderStatus;
  dispatchStatus: DispatchStatus;
  dispatchAttempts: number;
  paymentStatus: PaymentStatus;
  total: number;
  dropoffLat: number;
  dropoffLng: number;
  estimatedDeliveryAt: Date | null;
  placedAt: Date;
  acceptedAt: Date | null;
  readyAt: Date | null;
  pickedUpAt: Date | null;
  deliveredAt: Date | null;
  cancelledAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  items?: OrderItemResponse[];
  statusHistory?: OrderStatusHistoryItem[];
}
