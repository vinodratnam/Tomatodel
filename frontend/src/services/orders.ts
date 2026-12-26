import {
  CreateOrderPayload,
  DevPayResponse,
  ListOrdersResponse,
  OrderResponse,
  OrderStatus,
} from '../types/order';
import { apiClient } from './api';

export interface FetchOrdersParams {
  limit?: number;
  offset?: number;
}

export function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `ord-${crypto.randomUUID()}`;
  }
  return `ord-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

export async function createOrder(
  payload: CreateOrderPayload,
  idempotencyKey: string
): Promise<{ order: OrderResponse; duplicate: boolean }> {
  const response = await apiClient.post<OrderResponse>('/orders', payload, {
    headers: {
      'Idempotency-Key': idempotencyKey,
    },
  });
  return {
    order: response.data,
    duplicate: response.status === 200,
  };
}

export async function fetchOrders(params: FetchOrdersParams = {}): Promise<ListOrdersResponse> {
  const { limit = 20, offset = 0 } = params;
  const response = await apiClient.get<ListOrdersResponse>('/orders', {
    params: { limit, offset },
  });
  return response.data;
}

export async function fetchOrderById(orderId: string): Promise<OrderResponse> {
  const response = await apiClient.get<OrderResponse>(`/orders/${orderId}`);
  return response.data;
}

export async function updateOrderStatus(
  orderId: string,
  status: OrderStatus,
  reason?: string
): Promise<OrderResponse> {
  const response = await apiClient.post<OrderResponse>(`/orders/${orderId}/status`, {
    status,
    ...(reason ? { reason } : {}),
  });
  return response.data;
}

export async function simulateDevPayment(orderId: string): Promise<DevPayResponse> {
  const response = await apiClient.post<DevPayResponse>('/payments/dev/pay', {
    orderId,
  });
  return response.data;
}
