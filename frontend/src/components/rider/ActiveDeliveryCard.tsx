import { Bike, CheckCircle2, MapPin, PackageCheck, RefreshCw } from 'lucide-react';
import { OrderResponse, OrderStatus } from '../../types/order';
import { formatCoordinates, formatCurrency } from '../../utils/format';
import { OrderStatusBadge } from '../OrderStatusBadge';
import { Button, Card } from '../ui';
import { DeliveryStatusStepper } from './DeliveryStatusStepper';

interface ActiveDeliveryCardProps {
  order: OrderResponse;
  busy: boolean;
  onRefresh: (orderId: string) => void;
  onTransition: (order: OrderResponse, nextStatus: OrderStatus) => void;
}

export function ActiveDeliveryCard({
  order,
  busy,
  onRefresh,
  onTransition,
}: ActiveDeliveryCardProps) {
  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-purple-soft text-brand-purple">
            <Bike className="h-5 w-5" />
          </span>
          <div>
            <h3 className="text-base font-extrabold text-ink-primary">
              Order #{order.id.slice(0, 8)}
            </h3>
            <p className="font-mono text-[11px] text-ink-muted">{order.id}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <OrderStatusBadge status={order.status} />
          <Button
            variant="ghost"
            size="sm"
            loading={busy}
            onClick={() => onRefresh(order.id)}
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
          >
            Refresh
          </Button>
        </div>
      </div>

      <DeliveryStatusStepper status={order.status} />

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-warm-border bg-warm-canvas px-3.5 py-2.5 text-xs">
        <span className="inline-flex items-center gap-1.5 font-medium text-ink-secondary">
          <MapPin className="h-3.5 w-3.5 text-brand-coral" />
          Drop-off: {formatCoordinates(order.dropoffLat, order.dropoffLng)}
        </span>
        <span className="font-extrabold text-ink-primary">{formatCurrency(order.total)}</span>
      </div>

      {order.items && order.items.length > 0 && (
        <ul className="space-y-1 text-xs text-ink-secondary">
          {order.items.map((item) => (
            <li key={item.id} className="flex justify-between gap-2">
              <span className="font-semibold text-ink-primary">
                {item.quantity}× {item.itemName}
              </span>
              <span>{formatCurrency(item.lineTotal)}</span>
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap gap-2.5 border-t border-warm-border pt-3">
        {order.status === 'READY' && (
          <Button
            variant="primary"
            size="sm"
            loading={busy}
            disabled={busy}
            onClick={() => onTransition(order, 'PICKED_UP')}
            leftIcon={<PackageCheck className="h-4 w-4" />}
          >
            Mark PICKED_UP
          </Button>
        )}

        {order.status === 'PICKED_UP' && (
          <Button
            variant="accent"
            size="sm"
            loading={busy}
            disabled={busy}
            onClick={() => onTransition(order, 'DELIVERED')}
            leftIcon={<CheckCircle2 className="h-4 w-4" />}
          >
            Mark DELIVERED
          </Button>
        )}

        {order.status === 'DELIVERED' && (
          <span className="text-xs font-semibold text-emerald-700">
            Delivery completed!
          </span>
        )}
      </div>
    </Card>
  );
}
