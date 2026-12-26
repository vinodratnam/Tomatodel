import axios from 'axios';
import { AlertCircle, Bike, CheckCircle2, Info, PackageCheck, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActiveDeliveryCard } from '../components/rider/ActiveDeliveryCard';
import { AvailabilityToggle } from '../components/rider/AvailabilityToggle';
import { LocationStatus } from '../components/rider/LocationStatus';
import { OfferCard } from '../components/rider/OfferCard';
import { RiderStats } from '../components/rider/RiderStats';
import { Badge, Button, EmptyState, LoadingSpinner, PageHeader } from '../components/ui';
import { useAuth } from '../hooks/useAuth';
import { extractApiErrorMessage } from '../services/api';
import { fetchOrderById, updateOrderStatus } from '../services/orders';
import {
  acceptRiderOffer,
  fetchRiderOffers,
  rejectRiderOffer,
  sendRiderLocation,
} from '../services/riders';
import { OrderResponse, OrderStatus } from '../types/order';
import { RiderOfferItem } from '../types/rider';

const LOCATION_INTERVAL_MS = 5_000;
const OFFERS_POLL_INTERVAL_MS = 4_000;
const SESSION_ORDERS_KEY = 'tomato_rider_session_orders_v1';

function loadSessionOrderIds(riderId: string | undefined): string[] {
  if (!riderId) return [];
  try {
    const raw = sessionStorage.getItem(`${SESSION_ORDERS_KEY}:${riderId}`);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function saveSessionOrderIds(riderId: string | undefined, ids: string[]) {
  if (!riderId) return;
  try {
    sessionStorage.setItem(`${SESSION_ORDERS_KEY}:${riderId}`, JSON.stringify(ids));
  } catch {
    // Ignore storage quota errors
  }
}

export function RiderDashboard() {
  const { user } = useAuth();
  const rider = user?.rider ?? null;
  const riderId = rider?.id;

  const [isOnline, setIsOnline] = useState(false);
  const [sendingLocation, setSendingLocation] = useState(false);
  const [lastCoords, setLastCoords] = useState<{
    lat: number;
    lng: number;
    heading?: number;
    speed?: number;
  } | null>(null);
  const [lastLocationAt, setLastLocationAt] = useState<string | null>(null);
  const [locationError, setLocationError] = useState<string | null>(null);

  const [offers, setOffers] = useState<RiderOfferItem[]>([]);
  const [offersLoading, setOffersLoading] = useState(true);
  const [offersError, setOffersError] = useState<string | null>(null);
  const [busyOfferId, setBusyOfferId] = useState<string | null>(null);

  const [orders, setOrders] = useState<OrderResponse[]>([]);
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const locationInFlightRef = useRef(false);
  const offersInFlightRef = useRef(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const showToast = useCallback((kind: 'success' | 'error', text: string) => {
    setToast({ kind, text });
  }, []);

  const pollOffers = useCallback(
    async (initial = false) => {
      if (!riderId || offersInFlightRef.current) return;
      offersInFlightRef.current = true;
      if (initial) setOffersLoading(true);

      try {
        const res = await fetchRiderOffers(riderId);
        if (!isMountedRef.current) return;
        // Deduplicate by offer_id defensively.
        const unique = new Map<string, RiderOfferItem>();
        for (const item of res.offers) {
          unique.set(item.offer_id, item);
        }
        setOffers([...unique.values()]);
        setOffersError(null);
      } catch (err) {
        if (!isMountedRef.current) return;
        setOffersError(extractApiErrorMessage(err));
      } finally {
        offersInFlightRef.current = false;
        if (isMountedRef.current && initial) setOffersLoading(false);
      }
    },
    [riderId]
  );

  // Initial load + 4s offers polling (cleaned up on unmount/logout).
  useEffect(() => {
    if (!riderId) {
      setOffersLoading(false);
      return;
    }
    void pollOffers(true);
    const timer = window.setInterval(() => {
      void pollOffers(false);
    }, OFFERS_POLL_INTERVAL_MS);
    return () => {
      window.clearInterval(timer);
    };
  }, [riderId, pollOffers]);

  // Restore session-tracked deliveries and refresh authoritative state from backend.
  useEffect(() => {
    const ids = loadSessionOrderIds(riderId);
    if (!riderId || ids.length === 0) return;

    let cancelled = false;
    (async () => {
      const results = await Promise.allSettled(ids.map((id) => fetchOrderById(id)));
      if (cancelled) return;
      const loaded: OrderResponse[] = [];
      for (const r of results) {
        if (r.status === 'fulfilled') loaded.push(r.value);
      }
      setOrders(loaded);
    })();

    return () => {
      cancelled = true;
    };
  }, [riderId]);

  const sendCurrentPosition = useCallback(async (): Promise<boolean> => {
    if (!riderId || locationInFlightRef.current) return false;
    if (!navigator.geolocation) {
      setLocationError(
        'Browser geolocation is not available. Cannot go online without real coordinates.'
      );
      return false;
    }

    locationInFlightRef.current = true;
    setSendingLocation(true);

    try {
      const position = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: true,
          timeout: 10_000,
          maximumAge: 3_000,
        });
      });

      const payload = {
        lat: position.coords.latitude,
        lng: position.coords.longitude,
        ...(position.coords.heading !== null && Number.isFinite(position.coords.heading)
          ? { heading: position.coords.heading }
          : {}),
        ...(position.coords.speed !== null && Number.isFinite(position.coords.speed)
          ? { speed: Math.max(0, position.coords.speed * 3.6) } // m/s -> km/h
          : {}),
      };

      const res = await sendRiderLocation(riderId, payload);
      if (!isMountedRef.current) return false;
      setLastCoords(payload);
      setLastLocationAt(res.recordedAt);
      setLocationError(null);
      return true;
    } catch (err) {
      if (!isMountedRef.current) return false;
      if (err && typeof err === 'object' && 'code' in err) {
        const geoErr = err as GeolocationPositionError;
        if (geoErr.code === geoErr.PERMISSION_DENIED) {
          setLocationError(
            'Location permission denied. Enable browser location access to go online — fake coordinates are never sent.'
          );
          setIsOnline(false);
          return false;
        }
        setLocationError(geoErr.message || 'Unable to obtain current GPS position.');
        return false;
      }
      setLocationError(extractApiErrorMessage(err));
      return false;
    } finally {
      locationInFlightRef.current = false;
      if (isMountedRef.current) setSendingLocation(false);
    }
  }, [riderId]);

  // 5-second location heartbeat while online; stopped immediately when offline/unmounted.
  useEffect(() => {
    if (!isOnline || !riderId) return;
    const timer = window.setInterval(() => {
      void sendCurrentPosition();
    }, LOCATION_INTERVAL_MS);
    return () => {
      window.clearInterval(timer);
    };
  }, [isOnline, riderId, sendCurrentPosition]);

  const handleToggleOnline = async () => {
    if (isOnline) {
      setIsOnline(false);
      setToast({
        kind: 'success',
        text: 'You are now offline. Location updates stopped (Redis state expires after 60s).',
      });
      return;
    }

    const ok = await sendCurrentPosition();
    if (ok) {
      setIsOnline(true);
      showToast('success', 'You are now online and sharing live GPS every 5 seconds.');
    }
  };

  const handleAcceptOffer = async (offer: RiderOfferItem) => {
    if (!riderId || busyOfferId) return;
    setBusyOfferId(offer.offer_id);
    setToast(null);

    try {
      await acceptRiderOffer(riderId, offer.offer_id);
      const order = await fetchOrderById(offer.order_id);
      setOrders((prev) => {
        const next = [order, ...prev.filter((o) => o.id !== order.id)];
        saveSessionOrderIds(
          riderId,
          next.map((o) => o.id)
        );
        return next;
      });
      showToast('success', `Accepted order #${order.id.slice(0, 8)}!`);
      await pollOffers(false);
    } catch (err) {
      if (axios.isAxiosError(err) && err.response?.status === 409) {
        showToast('error', `Could not accept offer: ${extractApiErrorMessage(err)}`);
        await pollOffers(false);
      } else {
        showToast('error', extractApiErrorMessage(err));
      }
    } finally {
      setBusyOfferId(null);
    }
  };

  const handleRejectOffer = async (offer: RiderOfferItem) => {
    if (!riderId || busyOfferId) return;
    setBusyOfferId(offer.offer_id);
    setToast(null);

    try {
      await rejectRiderOffer(riderId, offer.offer_id);
      showToast('success', `Rejected offer #${offer.offer_id.slice(0, 8)}.`);
      await pollOffers(false);
    } catch (err) {
      showToast('error', extractApiErrorMessage(err));
      await pollOffers(false);
    } finally {
      setBusyOfferId(null);
    }
  };

  const handleRefreshOrder = async (orderId: string) => {
    setBusyOrderId(orderId);
    try {
      const fresh = await fetchOrderById(orderId);
      setOrders((prev) => prev.map((o) => (o.id === fresh.id ? fresh : o)));
    } catch (err) {
      showToast('error', extractApiErrorMessage(err));
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleOrderTransition = async (order: OrderResponse, nextStatus: OrderStatus) => {
    if (busyOrderId) return;
    setBusyOrderId(order.id);
    setToast(null);

    try {
      const updated = await updateOrderStatus(order.id, nextStatus);
      const fresh = await fetchOrderById(updated.id).catch(() => updated);
      setOrders((prev) => prev.map((o) => (o.id === fresh.id ? fresh : o)));
      showToast(
        'success',
        nextStatus === 'PICKED_UP'
          ? `Order #${order.id.slice(0, 8)} marked PICKED_UP.`
          : `Order #${order.id.slice(0, 8)} marked DELIVERED!`
      );
    } catch (err) {
      showToast('error', extractApiErrorMessage(err));
    } finally {
      setBusyOrderId(null);
    }
  };

  const activeDeliveries = useMemo(
    () => orders.filter((o) => o.status === 'READY' || o.status === 'PICKED_UP'),
    [orders]
  );

  const completedSessionCount = useMemo(
    () => orders.filter((o) => o.status === 'DELIVERED').length,
    [orders]
  );

  return (
    <div className="animate-page-in space-y-6">
      <PageHeader
        title={`Rider · ${rider?.name ?? 'Partner'}`}
        subtitle="Go online with live GPS to receive dispatch offers and complete deliveries."
        icon={<Bike className="h-6 w-6" />}
        iconClassName="bg-brand-purple-soft text-brand-purple"
        badge={<Badge variant="purple">Capacity {rider?.capacity ?? 0}</Badge>}
        actions={
          <AvailabilityToggle
            isOnline={isOnline}
            sending={sendingLocation}
            onToggle={() => void handleToggleOnline()}
          />
        }
      />

      {toast && (
        <div
          role="status"
          className={`flex items-start justify-between gap-3 rounded-control border px-4 py-3 text-sm font-medium ${
            toast.kind === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-rose-200 bg-rose-50 text-rose-900'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {toast.kind === 'success' ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
            ) : (
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            )}
            <span>{toast.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-xs font-bold opacity-70 hover:opacity-100"
          >
            Dismiss
          </button>
        </div>
      )}

      <RiderStats
        offersCount={offers.length}
        activeCount={activeDeliveries.length}
        reservedCount={offers.length}
        capacity={rider?.capacity ?? 0}
        completedSessionCount={completedSessionCount}
      />

      <LocationStatus
        isOnline={isOnline}
        lastCoords={lastCoords}
        lastUpdatedAt={lastLocationAt}
        locationError={locationError}
      />

      {/* Incoming dispatch offers */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-extrabold text-ink-primary">Incoming Offers</h2>
            <Badge variant={offers.length > 0 ? 'orange' : 'slate'}>{offers.length}</Badge>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void pollOffers(false)}
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
          >
            Refresh
          </Button>
        </div>

        {offersError && (
          <div className="flex items-start gap-2 rounded-control border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            <span>{offersError}</span>
          </div>
        )}

        {offersLoading ? (
          <div className="flex min-h-[140px] items-center justify-center rounded-card border border-warm-border bg-white shadow-card">
            <LoadingSpinner label="Checking for offers..." />
          </div>
        ) : offers.length === 0 ? (
          <EmptyState
            icon={<PackageCheck className="h-7 w-7" />}
            title="No pending offers right now"
            description={
              isOnline
                ? 'Stay online — new READY orders near your GPS location will appear here automatically every 4 seconds.'
                : 'Go online above to share your GPS location and become eligible for nearby dispatch offers.'
            }
            accentClassName="bg-brand-orange-soft text-brand-orange"
          />
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {offers.map((offer) => (
              <OfferCard
                key={offer.offer_id}
                offer={offer}
                busy={busyOfferId === offer.offer_id}
                onAccept={(o) => void handleAcceptOffer(o)}
                onReject={(o) => void handleRejectOffer(o)}
              />
            ))}
          </div>
        )}
      </section>

      {/* Active deliveries */}
      <section className="space-y-3">
        <h2 className="text-lg font-extrabold text-ink-primary">Active Deliveries</h2>

        {activeDeliveries.length === 0 ? (
          <EmptyState
            icon={<Bike className="h-7 w-7" />}
            title="No active deliveries"
            description="Accept an incoming offer above to view order details and update PICKED_UP / DELIVERED status."
            accentClassName="bg-brand-purple-soft text-brand-purple"
          />
        ) : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {activeDeliveries.map((order) => (
              <ActiveDeliveryCard
                key={order.id}
                order={order}
                busy={busyOrderId === order.id}
                onRefresh={(id) => void handleRefreshOrder(id)}
                onTransition={(o, s) => void handleOrderTransition(o, s)}
              />
            ))}
          </div>
        )}
      </section>

      {/* Honest backend capability notes */}
      <div className="flex items-start gap-2.5 rounded-control border border-warm-border bg-warm-muted px-4 py-3 text-xs text-ink-secondary">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-ink-muted" />
        <p>
          Online/offline state is controlled by live GPS pings (60s TTL in Redis — no separate
          availability toggle endpoint exists). Offer cards display exact backend fields (
          <code>offer_id</code>, <code>order_id</code>), and completed deliveries are tracked for
          this browser session (no rider assignment-history endpoint exists yet).
        </p>
      </div>
    </div>
  );
}
