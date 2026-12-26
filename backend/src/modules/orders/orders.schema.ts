import { OrderStatus } from '@prisma/client';
import { z } from 'zod';

export const orderItemInputSchema = z.object({
  menuItemId: z.string().uuid('Valid menuItemId UUID is required'),
  quantity: z
    .number()
    .int('Quantity must be an integer')
    .min(1, 'Quantity must be at least 1')
    .max(50, 'Quantity cannot exceed 50 per item'),
});

/**
 * Backward-compatible order creation schema:
 * - Legacy contract: { restaurantId, total, dropoffLat, dropoffLng }
 * - Item-aware contract: { restaurantId, items: [{ menuItemId, quantity }], dropoffLat, dropoffLng, total? }
 *   (When `items` is provided, the backend computes the trusted total from PostgreSQL menu_items using Prisma.Decimal;
 *    if `total` is also sent, it must match the calculated total exactly or the request is rejected.)
 */
export const createOrderSchema = z
  .object({
    restaurantId: z.string().uuid('Valid restaurantId UUID is required'),
    total: z.number().finite().positive('Order total must be positive').max(1_000_000).optional(),
    items: z
      .array(orderItemInputSchema)
      .min(1, 'At least one item is required when items is provided')
      .max(50, 'Order cannot contain more than 50 item entries')
      .optional(),
    dropoffLat: z.number().finite().min(-90).max(90),
    dropoffLng: z.number().finite().min(-180).max(180),
  })
  .refine((data) => (data.items && data.items.length > 0) || data.total !== undefined, {
    message: 'Either items or total must be provided',
    path: ['total'],
  });

export const orderIdParamsSchema = z.object({
  id: z.string().uuid('Valid order UUID is required'),
});

export const updateOrderStatusSchema = z.object({
  status: z.nativeEnum(OrderStatus),
  reason: z.string().trim().min(1).max(300).optional(),
});

export const listOrdersQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
  status: z.nativeEnum(OrderStatus).optional(),
});

export type OrderItemInput = z.infer<typeof orderItemInputSchema>;
export type CreateOrderInput = z.infer<typeof createOrderSchema>;
export type UpdateOrderStatusInput = z.infer<typeof updateOrderStatusSchema>;
export type ListOrdersQuery = z.infer<typeof listOrdersQuerySchema>;
