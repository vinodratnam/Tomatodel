import {
  AlertCircle,
  ArrowRight,
  Clock,
  ReceiptText,
  RefreshCw,
  Store,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { OrderStatusBadge, PaymentStatusBadge } from '../components/OrderStatusBadge';
import { Button, Card, EmptyState, LoadingSpinner, PageHeader } from '../components/ui';
import { extractApiErrorMessage } from '../services/api';
import { fetchOrders } from '../services/orders';
import { OrderResponse } from '../types/order';
import { formatCurrency } from '../utils/format';

const PAGE_LIMIT = 20;

export function OrdersPage() {
  const [orders, setOrders] = useState<OrderResponse[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadOrders = useCallback(async (offset = 0, append = false) => {
    if (append) {
      setLoadingMore(true);
    } else {
      setLoading(true);
    }
    setError(null);

    try {
      const data = await fetchOrders({ limit: PAGE_LIMIT, offset });
      setTotal(data.total);
      setOrders((prev) => (append ? [...prev, ...data.orders] : data.orders));
    } catch (err) {
      setError(extractApiErrorMessage(err));
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, []);

  useEffect(() => {
    void loadOrders(0, false);
  }, [loadOrders]);

  const hasMore = orders.length < total;

  return (
    <div className="space-y-6">
      <PageHeader
        title="My Orders"
        subtitle="Your real order history, authoritative totals, and live payment status."
        icon={<ReceiptText className="h-6 w-6" />}
        iconClassName="bg-brand-purple-soft text-brand-purple"
        actions={
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void loadOrders(0, false)}
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
          >
            Refresh
          </Button>
        }
      />

      {loading ? (
        <div className="flex min-h-[260px] items-center justify-center rounded-card border border-warm-border bg-white shadow-card">
          <LoadingSpinner label="Loading your orders..." />
        </div>
      ) : error ? (
        <Card className="border-rose-200 bg-rose-50/70">
          <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
              <div>
                <h2 className="text-sm font-bold text-rose-900">Unable to load orders</h2>
                <p className="mt-0.5 text-sm text-rose-700">{error}</p>
              </div>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void loadOrders(0, false)}
              leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
            >
              Try again
            </Button>
          </div>
        </Card>
      ) : orders.length === 0 ? (
        <EmptyState
          icon={<ReceiptText className="h-7 w-7" />}
          title="No orders yet"
          description="Once you place an order, it will appear here with its status and item snapshot."
          accentClassName="bg-brand-purple-soft text-brand-purple"
          action={
            <Link to="/customer">
              <Button variant="primary" size="sm" leftIcon={<Store className="h-4 w-4" />}>
                Browse restaurants
              </Button>
            </Link>
          }
        />
      ) : (
        <>
          <div className="space-y-4">
            {orders.map((order) => {
              const itemSummary =
                order.items && order.items.length > 0
                  ? order.items.map((item) => `${item.quantity}× ${item.itemName}`).join(', ')
                  : 'Legacy order (no itemized breakdown)';

              return (
                <Link
                  key={order.id}
                  to={`/customer/orders/${order.id}`}
                  className="group block rounded-card focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-orange focus-visible:ring-offset-2"
                >
                  <Card interactive className="border-warm-border">
                    <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0 flex-1 space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-bold text-ink-secondary">
                            #{order.id.slice(0, 8)}
                          </span>
                          <OrderStatusBadge status={order.status} />
                          <PaymentStatusBadge status={order.paymentStatus} />
                        </div>

                        <p className="truncate text-sm font-bold text-ink-primary">{itemSummary}</p>

                        <p className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-muted">
                          <Clock className="h-3.5 w-3.5" />
                          <span>{new Date(order.createdAt).toLocaleString()}</span>
                        </p>
                      </div>

                      <div className="flex items-center justify-between gap-4 sm:flex-col sm:items-end">
                        <span className="text-lg font-extrabold text-ink-primary">
                          {formatCurrency(order.total)}
                        </span>
                        <span className="inline-flex items-center gap-1 text-xs font-bold text-brand-orange transition group-hover:translate-x-0.5">
                          View details
                          <ArrowRight className="h-3.5 w-3.5" />
                        </span>
                      </div>
                    </div>
                  </Card>
                </Link>
              );
            })}
          </div>

          {hasMore && (
            <div className="flex justify-center pt-2">
              <Button
                variant="outline"
                loading={loadingMore}
                onClick={() => void loadOrders(orders.length, true)}
              >
                Load more orders
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
