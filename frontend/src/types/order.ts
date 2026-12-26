export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'READY'
  | 'PICKED_UP'
  | 'DELIVERED'
  | 'CANCELLED';

export type DispatchStatus =
  | 'IDLE'
  | 'SEARCHING'
  | 'OFFERED'
  | 'ASSIGNED'
  | 'UNASSIGNED'
  | 'CANCELLED';

export type PaymentStatus = 'PENDING' | 'PAID' | 'FAILED';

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
  createdAt: string;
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
  estimatedDeliveryAt: string | null;
  placedAt: string;
  acceptedAt: string | null;
  readyAt: string | null;
  pickedUpAt: string | null;
  deliveredAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
  updatedAt: string;
  items?: OrderItemResponse[];
  statusHistory?: OrderStatusHistoryItem[];
}

export interface ListOrdersResponse {
  orders: OrderResponse[];
  total: number;
  limit: number;
  offset: number;
}

export interface CreateOrderItemInput {
  menuItemId: string;
  quantity: number;
}

export interface CreateOrderPayload {
  restaurantId: string;
  items: CreateOrderItemInput[];
  dropoffLat: number;
  dropoffLng: number;
}

export interface DevPayResponse {
  received: boolean;
  duplicate?: boolean;
  orderId?: string;
  paymentStatus?: PaymentStatus;
}
