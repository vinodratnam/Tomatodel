import axios from 'axios';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  CreditCard,
  MapPin,
  Navigation,
  RefreshCw,
  ShieldCheck,
  ShoppingBag,
  Store,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { PaymentStatusBadge } from '../components/OrderStatusBadge';
import { Badge, Button, Card, EmptyState, Input, LoadingSpinner, PageHeader } from '../components/ui';
import { useCart } from '../hooks/useCart';
import { extractApiErrorMessage } from '../services/api';
import { createOrder, generateIdempotencyKey, simulateDevPayment } from '../services/orders';
import { fetchRestaurantMenu } from '../services/restaurants';
import { OrderResponse } from '../types/order';
import { formatCurrency } from '../utils/format';

function parseCoordinate(value: string, min: number, max: number): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < min || num > max) return null;
  return num;
}

export function CheckoutPage() {
  const navigate = useNavigate();
  const {
    cart,
    subtotal,
    hasUnavailableItems,
    removeUnavailableItems,
    reconcileMenuAvailability,
    clearCart,
  } = useCart();

  const [latInput, setLatInput] = useState(() =>
    cart.restaurant ? (cart.restaurant.lat + 0.01).toFixed(4) : ''
  );
  const [lngInput, setLngInput] = useState(() =>
    cart.restaurant ? (cart.restaurant.lng + 0.01).toFixed(4) : ''
  );
  const [locating, setLocating] = useState(false);
  const [validatingMenu, setValidatingMenu] = useState(false);
  const [submittingOrder, setSubmittingOrder] = useState(false);
  const [paying, setPaying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [createdOrder, setCreatedOrder] = useState<OrderResponse | null>(null);

  // Keep a stable Idempotency-Key per unique checkout payload so retries never duplicate orders.
  const idempotencyRef = useRef<{ signature: string; key: string } | null>(null);

  const validateCartAgainstLiveMenu = useCallback(async () => {
    if (!cart.restaurant || cart.items.length === 0) return;
    setValidatingMenu(true);
    setError(null);
    try {
      const menu = await fetchRestaurantMenu(cart.restaurant.id);
      reconcileMenuAvailability(cart.restaurant.id, menu.items);
    } catch (err) {
      setError(`Could not validate menu availability: ${extractApiErrorMessage(err)}`);
    } finally {
      setValidatingMenu(false);
    }
  }, [cart.items.length, cart.restaurant, reconcileMenuAvailability]);

  useEffect(() => {
    if (cart.restaurant && cart.items.length > 0 && !createdOrder) {
      void validateCartAgainstLiveMenu();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cart.restaurant?.id]);

  const parsedLat = useMemo(() => parseCoordinate(latInput, -90, 90), [latInput]);
  const parsedLng = useMemo(() => parseCoordinate(lngInput, -180, 180), [lngInput]);

  const latError =
    latInput.trim() && parsedLat === null ? 'Latitude must be between -90 and 90' : undefined;
  const lngError =
    lngInput.trim() && parsedLng === null ? 'Longitude must be between -180 and 180' : undefined;

  const activeItems = useMemo(
    () => cart.items.filter((entry) => !entry.unavailable),
    [cart.items]
  );

  const handleUseCurrentLocation = () => {
    if (!navigator.geolocation) {
      setError('Geolocation is not supported by your browser. Enter coordinates manually.');
      return;
    }
    setLocating(true);
    setError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLatInput(pos.coords.latitude.toFixed(6));
        setLngInput(pos.coords.longitude.toFixed(6));
        setLocating(false);
      },
      (geoErr) => {
        setError(geoErr.message || 'Unable to retrieve your current location.');
        setLocating(false);
      },
      { timeout: 10_000 }
    );
  };

  const getIdempotencyKeyForPayload = (signature: string): string => {
    if (idempotencyRef.current && idempotencyRef.current.signature === signature) {
      return idempotencyRef.current.key;
    }
    const nextKey = generateIdempotencyKey();
    idempotencyRef.current = { signature, key: nextKey };
    return nextKey;
  };

  const handleDevPayment = async (orderId: string) => {
    setPaying(true);
    setError(null);
    setInfo(null);

    try {
      const result = await simulateDevPayment(orderId);
      if (!result.received) {
        setError('Payment was not confirmed. Your cart has been preserved so you can retry.');
        return;
      }

      // Clear cart ONLY after successful order placement AND confirmed payment.
      clearCart();
      idempotencyRef.current = null;
      navigate(`/customer/orders/${orderId}`, {
        state: { justPaid: true },
      });
    } catch (err) {
      if (axios.isAxiosError(err) && err.response?.status === 404) {
        setError(
          'Development payment simulator is disabled on the server (ENABLE_DEV_PAYMENT_SIM is not enabled). ' +
            'Your order was created with PENDING payment and your cart has been preserved.'
        );
      } else {
        setError(
          `Payment failed: ${extractApiErrorMessage(err)}. Your order is saved as PENDING and your cart has been preserved so you can retry.`
        );
      }
    } finally {
      setPaying(false);
    }
  };

  const handlePlaceOrderAndPay = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);

    if (createdOrder) {
      await handleDevPayment(createdOrder.id);
      return;
    }

    if (!cart.restaurant || activeItems.length === 0) {
      setError('Add at least one available menu item before checking out.');
      return;
    }

    if (hasUnavailableItems) {
      setError('Please remove unavailable items from your cart before placing the order.');
      return;
    }

    if (parsedLat === null || parsedLng === null) {
      setError('Please enter valid delivery latitude and longitude coordinates.');
      return;
    }

    const sortedItems = [...activeItems]
      .sort((a, b) => a.menuItemId.localeCompare(b.menuItemId))
      .map((item) => ({ menuItemId: item.menuItemId, quantity: item.quantity }));

    const signature = JSON.stringify({
      restaurantId: cart.restaurant.id,
      items: sortedItems,
      dropoffLat: parsedLat,
      dropoffLng: parsedLng,
    });
    const idempotencyKey = getIdempotencyKeyForPayload(signature);

    setSubmittingOrder(true);
    let order: OrderResponse;
    try {
      const created = await createOrder(
        {
          restaurantId: cart.restaurant.id,
          items: sortedItems,
          dropoffLat: parsedLat,
          dropoffLng: parsedLng,
        },
        idempotencyKey
      );
      order = created.order;
      setCreatedOrder(order);
      if (created.duplicate) {
        setInfo('Existing order matched your Idempotency-Key. Proceeding to payment.');
      }
    } catch (err) {
      setError(extractApiErrorMessage(err));
      setSubmittingOrder(false);
      return;
    } finally {
      setSubmittingOrder(false);
    }

    if (order.paymentStatus === 'PAID') {
      clearCart();
      idempotencyRef.current = null;
      navigate(`/customer/orders/${order.id}`, { state: { justPaid: true } });
      return;
    }

    await handleDevPayment(order.id);
  };

  if (cart.items.length === 0 && !createdOrder) {
    return (
      <div className="space-y-6">
        <Link
          to="/customer"
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-ink-secondary transition hover:text-brand-orange"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to restaurants
        </Link>
        <EmptyState
          icon={<ShoppingBag className="h-7 w-7" />}
          title="Nothing to check out yet"
          description="Add available items from a restaurant menu to place an order."
          accentClassName="bg-brand-orange-soft text-brand-orange"
          action={
            <Link to="/customer">
              <Button variant="primary" size="sm">
                Browse restaurants
              </Button>
            </Link>
          }
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <Link
        to={cart.restaurant ? `/customer/restaurants/${cart.restaurant.id}` : '/customer'}
        className="inline-flex items-center gap-1.5 text-sm font-semibold text-ink-secondary transition hover:text-brand-orange"
      >
        <ArrowLeft className="h-4 w-4" />
        {cart.restaurant ? `Back to ${cart.restaurant.name}` : 'Back to restaurants'}
      </Link>

      <PageHeader
        title="Checkout"
        subtitle="Confirm your delivery location, review your items, and complete payment."
        icon={<CreditCard className="h-6 w-6" />}
        iconClassName="bg-brand-orange-soft text-brand-orange"
        badge={<Badge variant="purple">Server-verified total</Badge>}
      />

      {error && (
        <Card className="border-rose-200 bg-rose-50/70">
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
            <div className="flex-1 text-sm text-rose-800">
              <p className="font-bold text-rose-900">Action needed</p>
              <p className="mt-0.5">{error}</p>
              {createdOrder && (
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button
                    variant="primary"
                    size="sm"
                    loading={paying}
                    onClick={() => void handleDevPayment(createdOrder.id)}
                  >
                    Retry payment
                  </Button>
                  <Link to={`/customer/orders/${createdOrder.id}`}>
                    <Button variant="outline" size="sm">
                      View order details
                    </Button>
                  </Link>
                </div>
              )}
            </div>
          </div>
        </Card>
      )}

      {info && (
        <div className="flex items-center gap-2.5 rounded-control border border-sky-200 bg-sky-50 px-4 py-3 text-sm font-medium text-sky-900">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-sky-600" />
          <span>{info}</span>
        </div>
      )}

      {hasUnavailableItems && !createdOrder && (
        <div className="flex flex-col items-start gap-3 rounded-control border border-amber-200 bg-amber-50 p-4 text-amber-900 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5 text-sm">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <div>
              <p className="font-bold">Some cart items became unavailable</p>
              <p className="mt-0.5 text-amber-800">
                Remove unavailable items before placing your order.
              </p>
            </div>
          </div>
          <Button variant="outline" size="sm" onClick={removeUnavailableItems}>
            Remove unavailable
          </Button>
        </div>
      )}

      <form onSubmit={handlePlaceOrderAndPay} className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Left column: Delivery + items */}
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-coral-soft text-brand-coral">
                  <MapPin className="h-5 w-5" />
                </span>
                <div>
                  <h2 className="text-base font-extrabold text-ink-primary">Delivery location</h2>
                  <p className="text-xs text-ink-secondary">
                    Coordinates used for rider dispatch and delivery ETA
                  </p>
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                loading={locating}
                disabled={Boolean(createdOrder)}
                onClick={handleUseCurrentLocation}
                leftIcon={<Navigation className="h-3.5 w-3.5" />}
              >
                Use my location
              </Button>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Input
                label="Drop-off latitude"
                name="dropoffLat"
                type="number"
                step="any"
                required
                disabled={Boolean(createdOrder)}
                value={latInput}
                onChange={(e) => setLatInput(e.target.value)}
                placeholder="17.4485"
                error={latError}
              />
              <Input
                label="Drop-off longitude"
                name="dropoffLng"
                type="number"
                step="any"
                required
                disabled={Boolean(createdOrder)}
                value={lngInput}
                onChange={(e) => setLngInput(e.target.value)}
                placeholder="78.3908"
                error={lngError}
              />
            </div>
          </Card>

          <Card>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-purple-soft text-brand-purple">
                  <Store className="h-5 w-5" />
                </span>
                <div>
                  <h2 className="text-base font-extrabold text-ink-primary">
                    {cart.restaurant?.name ?? 'Order items'}
                  </h2>
                  <p className="text-xs text-ink-secondary">
                    {createdOrder
                      ? `Order created · ID ${createdOrder.id.slice(0, 8)}…`
                      : `${activeItems.length} available ${activeItems.length === 1 ? 'item' : 'items'}`}
                  </p>
                </div>
              </div>

              {!createdOrder && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  loading={validatingMenu}
                  onClick={() => void validateCartAgainstLiveMenu()}
                  leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                >
                  Re-check availability
                </Button>
              )}
            </div>

            {validatingMenu ? (
              <div className="py-6">
                <LoadingSpinner label="Validating live menu availability..." />
              </div>
            ) : createdOrder?.items && createdOrder.items.length > 0 ? (
              <ul className="divide-y divide-warm-border">
                {createdOrder.items.map((item) => (
                  <li key={item.id} className="flex items-center justify-between gap-4 py-3">
                    <div className="min-w-0">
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
              <ul className="divide-y divide-warm-border">
                {cart.items.map((item) => (
                  <li key={item.menuItemId} className="flex items-center justify-between gap-4 py-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <p
                          className={`text-sm font-bold ${
                            item.unavailable
                              ? 'text-ink-muted line-through'
                              : 'text-ink-primary'
                          }`}
                        >
                          {item.name}
                        </p>
                        {item.unavailable && <Badge variant="amber">Unavailable</Badge>}
                      </div>
                      <p className="text-xs text-ink-secondary">
                        {formatCurrency(item.price)} × {item.quantity}
                      </p>
                    </div>
                    <span
                      className={`text-sm font-extrabold ${
                        item.unavailable ? 'text-ink-muted line-through' : 'text-ink-primary'
                      }`}
                    >
                      {formatCurrency(item.price * item.quantity)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        {/* Right column: Summary & payment CTA */}
        <div className="space-y-4">
          <Card className="sticky top-24 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-extrabold text-ink-primary">Order summary</h2>
              {createdOrder && <PaymentStatusBadge status={createdOrder.paymentStatus} />}
            </div>

            <div className="space-y-2 border-t border-warm-border pt-3 text-sm">
              <div className="flex items-center justify-between text-ink-secondary">
                <span>{createdOrder ? 'Authoritative total' : 'Estimated subtotal'}</span>
                <span className="text-lg font-extrabold text-ink-primary">
                  {formatCurrency(createdOrder ? createdOrder.total : subtotal)}
                </span>
              </div>
              <p className="flex items-start gap-1.5 text-xs text-ink-muted">
                <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                <span>
                  {createdOrder
                    ? 'Locked in by PostgreSQL from live menu prices at order creation.'
                    : 'Preview only — the backend calculates the final authoritative total from live menu prices.'}
                </span>
              </p>
            </div>

            <Button
              type="submit"
              variant="primary"
              size="lg"
              className="w-full"
              loading={submittingOrder || paying}
              disabled={
                !createdOrder &&
                (activeItems.length === 0 ||
                  hasUnavailableItems ||
                  validatingMenu ||
                  parsedLat === null ||
                  parsedLng === null)
              }
              leftIcon={<CreditCard className="h-4 w-4" />}
            >
              {createdOrder ? 'Pay now (Dev simulator)' : 'Place order & pay'}
            </Button>

            <p className="text-center text-[11px] font-medium text-ink-muted">
              Uses the server-side development payment simulator. No payment secrets are sent to or
              stored in the browser.
            </p>
          </Card>
        </div>
      </form>
    </div>
  );
}
