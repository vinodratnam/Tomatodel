import { OrderStatus, PaymentStatus } from '../types/order';
import { Badge } from './ui';
import { BadgeVariant } from './ui/Badge';

const ORDER_STATUS_META: Record<OrderStatus, { label: string; variant: BadgeVariant }> = {
  PLACED: { label: 'Placed', variant: 'amber' },
  ACCEPTED: { label: 'Accepted', variant: 'sky' },
  READY: { label: 'Ready', variant: 'purple' },
  PICKED_UP: { label: 'Picked up', variant: 'orange' },
  DELIVERED: { label: 'Delivered', variant: 'emerald' },
  CANCELLED: { label: 'Cancelled', variant: 'slate' },
};

const PAYMENT_STATUS_META: Record<PaymentStatus, { label: string; variant: BadgeVariant }> = {
  PENDING: { label: 'Payment pending', variant: 'amber' },
  PAID: { label: 'Paid', variant: 'emerald' },
  FAILED: { label: 'Payment failed', variant: 'coral' },
};

export function OrderStatusBadge({ status }: { status: OrderStatus }) {
  const meta = ORDER_STATUS_META[status] ?? { label: status, variant: 'slate' as BadgeVariant };
  return <Badge variant={meta.variant}>{meta.label}</Badge>;
}

export function PaymentStatusBadge({ status }: { status: PaymentStatus }) {
  const meta = PAYMENT_STATUS_META[status] ?? { label: status, variant: 'slate' as BadgeVariant };
  return <Badge variant={meta.variant}>{meta.label}</Badge>;
}
