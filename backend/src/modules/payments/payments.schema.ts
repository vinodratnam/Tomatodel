import { z } from 'zod';

export const paymentWebhookSchema = z.object({
  id: z.string().trim().min(1, 'Event id is required').max(255),
  type: z.literal('payment.succeeded', {
    errorMap: () => ({ message: 'Unsupported webhook event type' }),
  }),
  data: z.object({
    order_id: z.string().uuid('Valid order_id UUID is required'),
    // Accept number or numeric string so precision is preserved before Prisma.Decimal comparison.
    amount: z
      .union([z.number().finite().positive(), z.string().trim().regex(/^\d+(\.\d{1,2})?$/)])
      .refine((val) => {
        const str = typeof val === 'number' ? String(val) : val;
        const decimals = str.split('.')[1];
        return !decimals || decimals.length <= 2;
      }, 'Amount must have at most 2 decimal places'),
  }),
});

export const devPayOrderSchema = z.object({
  orderId: z.string().uuid('Valid orderId UUID is required'),
});

export type PaymentWebhookInput = z.infer<typeof paymentWebhookSchema>;
export type DevPayOrderInput = z.infer<typeof devPayOrderSchema>;
