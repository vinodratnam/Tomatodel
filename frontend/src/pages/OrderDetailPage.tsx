import axios from 'axios';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  CreditCard,
  MapPin,
  ReceiptText,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { LiveTrackingPanel } from '../components/LiveTrackingPanel';
import { OrderStatusBadge, PaymentStatusBadge } from '../components/OrderStatusBadge';
import { Button, Card, LoadingSpinner, PageHeader } from '../components/ui';
import { useOrderTracking } from '../hooks/useOrderTracking';
import { extractApiErrorMessage } from '../services/api';
import { fetchOrderById, simulateDevPayment, updateOrderStatus } from '../services/orders';
import { fetchRestaurantById } from '../services/restaurants';
import { OrderResponse } from '../types/order';
import { PublicRestaurant } from '../types/restaurant';
import { formatCoordinates, formatCurrency } from '../utils/format';

export function OrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const location = useLocation();
  const justPaid = Boolean((location.state as { justPaid?: boolean } | null)?.justPaid);

  const [order, setOrder] = useState<OrderResponse | null>(null);
  const [restaurant, setRestaurant] = useState<PublicRestaurant | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [paying, setPaying] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(
    justPaid ? 'Payment confirmed! Your order is placed and waiting for the restaurant.' : null
  );

  const loadOrder = useCallback(
    async (isRefresh = false) => {
      if (!id) {
        setError('Invalid order ID.');
        setLoading(false);
        return;
      }

      if (isRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);

      try {
        const data = await fetchOrderById(id);
        setOrder(data);
      } catch (err) {
        setError(extractApiErrorMessage(err));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [id]
  );

  useEffect(() => {
    void loadOrder(false);
  }, [loadOrder]);

  useEffect(() => {
    if (!order?.restaurantId) return;
    let cancelled = false;
    fetchRestaurantById(order.restaurantId)
      .then((data) => {
        if (!cancelled) setRestaurant(data);
      })
      .catch(() => {
        if (!cancelled) setRestaurant(null);
      });
    return () => {
      cancelled = true;
    };
  }, [order?.restaurantId]);

  const isTerminal = order?.status === 'DELIVERED' || order?.status === 'CANCELLED';

  const handleLiveStatusChange = useCallback(
    (nextStatus: OrderResponse['status'], nextDispatchStatus?: OrderResponse['dispatchStatus']) => {
      setOrder((prev) => {
        if (!prev) return prev;
        if (prev.status === nextStatus && (!nextDispatchStatus || prev.dispatchStatus === nextDispatchStatus)) {
          return prev;
        }
        return {
          ...prev,
          status: nextStatus,
          ...(nextDispatchStatus ? { dispatchStatus: nextDispatchStatus } : {}),
        };
      });
      if (order && nextStatus !== order.status) {
        void loadOrder(true);
      }
    },
    [loadOrder, order]
  );

  const { tracking, reconnect } = useOrderTracking(
    order?.id,
    Boolean(order && !isTerminal),
    handleLiveStatusChange
  );

  const handlePayNow = async () => {
    if (!order) return;
    setPaying(true);
    setError(null);
    setNotice(null);

    try {
      const result = await simulateDevPayment(order.id);
      if (result.received) {
        setNotice('Payment confirmed! Order status refreshed.');
        await loadOrder(true);
      } else {
        setError('Payment could not be confirmed.');
      }
    } catch (err) {
      if (axios.isAxiosError(err) && err.response?.status === 404) {
        setError(
          'Development payment simulator is disabled on the server (ENABLE_DEV_PAYMENT_SIM is not enabled).'
        );
      } else {
        setError(extractApiErrorMessage(err));
      }
    } finally {
      setPaying(false);
    }
  };

  const handleCancelOrder = async () => {
    if (!order) return;
    setCancelling(true);
    setError(null);
    setNotice(null);

    try {
      const updated = await updateOrderStatus(order.id, 'CANCELLED', 'Cancelled by customer');
      setOrder(updated);
      setNotice('Order cancelled.');
    } catch (err) {
      setError(extractApiErrorMessage(err));
    } finally {
      setCancelling(false);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-[320px] items-center justify-center rounded-card border border-warm-border bg-white shadow-card">
        <LoadingSpinner label="Loading order details..." />
      </div>
    );
  }

  if (error && !order) {
    return (
      <div className="space-y-4">
        <Link
          to="/customer/orders"
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-ink-secondary transition hover:text-brand-orange"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to orders
        </Link>
        <Card className="border-rose-200 bg-rose-50/70">
          <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
              <div>
                <h1 className="text-base font-bold text-rose-900">Could not load order</h1>
                <p className="mt-0.5 text-sm text-rose-700">{error}</p>
              </div>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void loadOrder(false)}
              leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
            >
              Try again
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  if (!order) return null;

  const canPay = order.paymentStatus === 'PENDING' && order.status !== 'CANCELLED';
  const canCancel = order.status === 'PLACED' || order.status === 'ACCEPTED';

  return (
    <div className="space-y-6">
      <Link
        to="/customer/orders"
        className="inline-flex items-center gap-1.5 text-sm font-semibold text-ink-secondary transition hover:text-brand-orange"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to orders
      </Link>

      <PageHeader
        title={`Order #${order.id.slice(0, 8)}`}
        subtitle={`Placed on ${new Date(order.createdAt).toLocaleString()}`}
        icon={<ReceiptText className="h-6 w-6" />}
        iconClassName="bg-brand-purple-soft text-brand-purple"
        badge={
          <div className="flex flex-wrap items-center gap-2">
            <OrderStatusBadge status={order.status} />
            <PaymentStatusBadge status={order.paymentStatus} />
          </div>
        }
        actions={
          <Button
            variant="ghost"
            size="sm"
            loading={refreshing}
            onClick={() => void loadOrder(true)}
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
          >
            Refresh
          </Button>
        }
      />

      {notice && (
        <div className="flex items-center gap-2.5 rounded-control border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
          <span>{notice}</span>
        </div>
      )}

      {error && (
        <Card className="border-rose-200 bg-rose-50/70">
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
            <p className="text-sm font-medium text-rose-800">{error}</p>
          </div>
        </Card>
      )}

      <LiveTrackingPanel
        tracking={tracking}
        fallbackStatus={order.status}
        onReconnect={reconnect}
        restaurantLocation={
          restaurant
            ? { lat: restaurant.lat, lng: restaurant.lng, name: restaurant.name }
            : null
        }
        dropoffLocation={{ lat: order.dropoffLat, lng: order.dropoffLng }}
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {/* Items snapshot */}
          <Card>
            <h2 className="mb-3 text-base font-extrabold text-ink-primary">Items ordered</h2>
            {order.items && order.items.length > 0 ? (
              <ul className="divide-y divide-warm-border">
                {order.items.map((item) => (
                  <li key={item.id} className="flex items-center justify-between gap-4 py-3">
                    <div>
                      <p className="text-sm font-bold text-ink-primary">{item.itemName}</p>
                      <p className="text-xs text-ink-secondary">
                        {formatCurrency(item.unitPrice)} × {item.quantity}
                      </p>
                    </div>
                    <span className="text-sm font-extrabold text-ink-primary">
                      {formatCurrency(item.lineTotal)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-ink-secondary">
                No itemized breakdown recorded for this legacy order.
              </p>
            )}

            <div className="mt-3 flex items-center justify-between border-t border-warm-border pt-3">
              <span className="text-sm font-semibold text-ink-secondary">Authoritative total</span>
              <span className="text-xl font-extrabold text-ink-primary">
                {formatCurrency(order.total)}
              </span>
            </div>
          </Card>

          {/* Status history */}
          <Card>
            <h2 className="mb-3 text-base font-extrabold text-ink-primary">Status history</h2>
            {order.statusHistory && order.statusHistory.length > 0 ? (
              <ol className="space-y-3">
                {order.statusHistory.map((entry) => (
                  <li key={entry.id} className="flex items-start gap-3">
                    <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full bg-brand-orange" />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <OrderStatusBadge status={entry.toStatus} />
                        {entry.reason && (
                          <span className="text-xs font-medium text-ink-secondary">
                            {entry.reason}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 inline-flex items-center gap-1 text-xs text-ink-muted">
                        <Clock className="h-3 w-3" />
                        {new Date(entry.createdAt).toLocaleString()}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="text-sm text-ink-secondary">No status transitions recorded yet.</p>
            )}
          </Card>
        </div>

        {/* Actions & metadata */}
        <div className="space-y-4">
          <Card className="space-y-3">
            <h2 className="text-base font-extrabold text-ink-primary">Delivery details</h2>
            <p className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-secondary">
              <MapPin className="h-4 w-4 text-brand-coral" />
              <span>{formatCoordinates(order.dropoffLat, order.dropoffLng)}</span>
            </p>
            <p className="text-xs text-ink-muted">
              Dispatch status: <span className="font-semibold text-ink-primary">{order.dispatchStatus}</span>
            </p>

            {canPay && (
              <Button
                variant="primary"
                size="md"
                className="w-full"
                loading={paying}
                onClick={() => void handlePayNow()}
                leftIcon={<CreditCard className="h-4 w-4" />}
              >
                Pay now (Dev simulator)
              </Button>
            )}

            {canCancel && (
              <Button
                variant="outline"
                size="sm"
                className="w-full text-rose-600 hover:border-rose-300 hover:bg-rose-50"
                loading={cancelling}
                onClick={() => void handleCancelOrder()}
                leftIcon={<XCircle className="h-4 w-4" />}
              >
                Cancel order
              </Button>
            )}

            <Link to={`/customer/support?orderId=${order.id}`} className="block">
              <Button variant="accent" size="sm" className="w-full">
                Ask AI Support about this order
              </Button>
            </Link>
          </Card>
        </div>
      </div>
    </div>
  );
}
