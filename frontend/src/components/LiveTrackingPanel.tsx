import {
  AlertCircle,
  Bike,
  Check,
  Clock,
  Compass,
  Gauge,
  MapPin,
  Radio,
  RefreshCw,
} from 'lucide-react';
import { LiveTrackingState } from '../hooks/useOrderTracking';
import { OrderStatus } from '../types/order';
import { formatCoordinates } from '../utils/format';
import { InteractiveMap, isValidCoordinate, MapMarkerItem } from './map/InteractiveMap';
import { Badge, Button, Card } from './ui';

const LIFECYCLE_STEPS: { status: OrderStatus; label: string }[] = [
  { status: 'PLACED', label: 'Placed' },
  { status: 'ACCEPTED', label: 'Accepted' },
  { status: 'READY', label: 'Ready' },
  { status: 'PICKED_UP', label: 'Picked up' },
  { status: 'DELIVERED', label: 'Delivered' },
];

function formatEta(etaSeconds: number | null): string {
  if (etaSeconds === null || etaSeconds < 0) return 'Unavailable';
  if (etaSeconds < 60) return `${Math.max(1, Math.round(etaSeconds))} sec`;
  const minutes = Math.ceil(etaSeconds / 60);
  return `${minutes} ${minutes === 1 ? 'min' : 'mins'}`;
}

interface LiveTrackingPanelProps {
  tracking: LiveTrackingState;
  fallbackStatus: OrderStatus;
  onReconnect: () => void;
  restaurantLocation?: { lat: number; lng: number; name?: string } | null;
  dropoffLocation?: { lat: number; lng: number } | null;
}

export function LiveTrackingPanel({
  tracking,
  fallbackStatus,
  onReconnect,
  restaurantLocation,
  dropoffLocation,
}: LiveTrackingPanelProps) {
  const activeStatus = tracking.status ?? fallbackStatus;
  const activeIndex = LIFECYCLE_STEPS.findIndex((step) => step.status === activeStatus);
  const isCancelled = activeStatus === 'CANCELLED';
  const isDelivered = activeStatus === 'DELIVERED';

  const connectionBadge = () => {
    if (isDelivered || isCancelled) {
      return <Badge variant="slate">Completed</Badge>;
    }
    switch (tracking.connectionState) {
      case 'connected':
        return (
          <Badge variant="emerald" icon={<Radio className="h-3 w-3 animate-pulse" />}>
            Live
          </Badge>
        );
      case 'connecting':
        return <Badge variant="sky">Connecting…</Badge>;
      case 'reconnecting':
        return <Badge variant="amber">Reconnecting…</Badge>;
      case 'error':
        return <Badge variant="coral">Disconnected</Badge>;
      default:
        return <Badge variant="slate">Offline</Badge>;
    }
  };

  return (
    <Card className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-orange-soft text-brand-orange">
            <Bike className="h-5 w-5" />
          </span>
          <div>
            <h2 className="text-base font-extrabold text-ink-primary">Live Tracking</h2>
            <p className="text-xs text-ink-secondary">
              {tracking.lastUpdatedAt
                ? `Updated ${new Date(tracking.lastUpdatedAt).toLocaleTimeString()}`
                : 'Real-time updates via SSE'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {connectionBadge()}
          {!isDelivered && !isCancelled && tracking.connectionState === 'error' && (
            <Button
              variant="outline"
              size="sm"
              onClick={onReconnect}
              leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
            >
              Reconnect
            </Button>
          )}
        </div>
      </div>

      {tracking.error && !isDelivered && !isCancelled && (
        <div className="flex items-start gap-2.5 rounded-control border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
          <span>{tracking.error}</span>
        </div>
      )}

      {/* Order lifecycle stepper */}
      {isCancelled ? (
        <div className="rounded-control border border-warm-border bg-warm-muted px-4 py-3 text-sm font-semibold text-ink-secondary">
          This order was cancelled. Live tracking is stopped.
        </div>
      ) : (
        <ol className="grid grid-cols-5 gap-2">
          {LIFECYCLE_STEPS.map((step, idx) => {
            const reached = activeIndex >= idx;
            const current = activeIndex === idx;
            return (
              <li key={step.status} className="flex flex-col items-center gap-1.5 text-center">
                <span
                  className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold transition ${
                    reached
                      ? current
                        ? 'bg-brand-orange text-white ring-4 ring-brand-orange/20'
                        : 'bg-emerald-500 text-white'
                      : 'bg-warm-muted text-ink-muted ring-1 ring-warm-border'
                  }`}
                >
                  {reached && !current ? <Check className="h-3.5 w-3.5" /> : idx + 1}
                </span>
                <span
                  className={`text-[11px] font-semibold leading-tight ${
                    reached ? 'text-ink-primary' : 'text-ink-muted'
                  }`}
                >
                  {step.label}
                </span>
              </li>
            );
          })}
        </ol>
      )}

      {/* ETA + Rider Location grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="rounded-control border border-warm-border bg-warm-canvas p-4">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-ink-muted">
            <Clock className="h-3.5 w-3.5 text-brand-purple" />
            <span>Estimated Arrival</span>
          </div>
          <p className="mt-2 text-2xl font-extrabold tracking-tight text-ink-primary">
            {isDelivered || isCancelled || tracking.etaStatus === 'COMPLETED'
              ? isCancelled
                ? 'Cancelled'
                : 'Delivered'
              : tracking.etaStatus === 'LIVE'
                ? formatEta(tracking.etaSeconds)
                : 'Unavailable'}
          </p>
          <p className="mt-1 text-xs text-ink-secondary">
            {isDelivered || isCancelled || tracking.etaStatus === 'COMPLETED'
              ? 'Order has reached a final state.'
              : tracking.etaStatus === 'LIVE' && tracking.distanceKm !== null
                ? `~${tracking.distanceKm.toFixed(2)} km remaining (straight-line × 1.3 road factor)`
                : tracking.etaStatus === 'UNAVAILABLE_NO_RIDER'
                  ? 'Waiting for a rider to be assigned.'
                  : tracking.etaStatus === 'UNAVAILABLE_STALE_RIDER'
                    ? 'Rider location is stale or offline (>60s).'
                    : 'Waiting for tracking snapshot…'}
          </p>
        </div>

        <div className="rounded-control border border-warm-border bg-warm-canvas p-4">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-ink-muted">
            <MapPin className="h-3.5 w-3.5 text-brand-coral" />
            <span>Rider Location</span>
          </div>
          {tracking.rider ? (
            <>
              <p className="mt-2 font-mono text-sm font-bold text-ink-primary">
                {formatCoordinates(tracking.rider.lat, tracking.rider.lng)}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-3 text-xs font-medium text-ink-secondary">
                {tracking.rider.speed !== undefined && (
                  <span className="inline-flex items-center gap-1">
                    <Gauge className="h-3.5 w-3.5 text-brand-orange" />
                    {tracking.rider.speed.toFixed(1)} km/h
                  </span>
                )}
                {tracking.rider.heading !== undefined && (
                  <span className="inline-flex items-center gap-1">
                    <Compass className="h-3.5 w-3.5 text-brand-purple" />
                    {Math.round(tracking.rider.heading)}°
                  </span>
                )}
              </div>
              <p className="mt-1.5 text-[11px] text-ink-muted">
                Last ping: {new Date(tracking.rider.lastSeenAt).toLocaleTimeString()}
              </p>
            </>
          ) : (
            <p className="mt-2 text-sm font-medium text-ink-secondary">
              {isDelivered
                ? 'Delivery completed.'
                : isCancelled
                  ? 'Order cancelled.'
                  : tracking.assignedRiderId
                    ? 'Rider assigned — waiting for fresh GPS location.'
                    : 'No rider assigned yet.'}
            </p>
          )}
        </div>
      </div>

      {/* Live Interactive Map: Restaurant, Rider (SSE-updated), and Delivery Destination */}
      {(() => {
        const markers: MapMarkerItem[] = [];
        if (restaurantLocation && isValidCoordinate(restaurantLocation.lat, restaurantLocation.lng)) {
          markers.push({
            id: 'tracking-restaurant',
            kind: 'restaurant',
            lat: restaurantLocation.lat,
            lng: restaurantLocation.lng,
            title: restaurantLocation.name ?? 'Restaurant',
            subtitle: 'Pickup location',
            detail: formatCoordinates(restaurantLocation.lat, restaurantLocation.lng),
          });
        }
        if (tracking.rider && isValidCoordinate(tracking.rider.lat, tracking.rider.lng)) {
          markers.push({
            id: 'tracking-rider',
            kind: 'rider',
            lat: tracking.rider.lat,
            lng: tracking.rider.lng,
            title: 'Assigned Rider',
            subtitle: isDelivered ? 'Delivered' : 'Live GPS position',
            detail: [
              formatCoordinates(tracking.rider.lat, tracking.rider.lng),
              tracking.rider.speed !== undefined ? `${tracking.rider.speed.toFixed(1)} km/h` : null,
              `Ping ${new Date(tracking.rider.lastSeenAt).toLocaleTimeString()}`,
            ]
              .filter(Boolean)
              .join(' · '),
          });
        }
        if (dropoffLocation && isValidCoordinate(dropoffLocation.lat, dropoffLocation.lng)) {
          markers.push({
            id: 'tracking-destination',
            kind: 'destination',
            lat: dropoffLocation.lat,
            lng: dropoffLocation.lng,
            title: 'Delivery Destination',
            subtitle: 'Drop-off point',
            detail: formatCoordinates(dropoffLocation.lat, dropoffLocation.lng),
          });
        }

        return (
          <InteractiveMap
            markers={markers}
            heightClassName="h-64 sm:h-80"
            ariaLabel="Live order delivery tracking map"
            emptyMessage="Waiting for valid restaurant, rider, or delivery coordinates."
            showRouteLine
            showLegend
          />
        );
      })()}

      {tracking.lastEventId && (
        <p className="text-right font-mono text-[10px] text-ink-muted">
          SSE seq #{tracking.lastEventId}
        </p>
      )}
    </Card>
  );
}
