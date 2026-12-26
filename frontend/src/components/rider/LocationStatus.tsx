import { AlertCircle, Compass, Gauge, MapPin } from 'lucide-react';
import { formatCoordinates } from '../../utils/format';
import { InteractiveMap, isValidCoordinate, MapMarkerItem } from '../map/InteractiveMap';
import { Card } from '../ui';

interface LocationStatusProps {
  isOnline: boolean;
  lastCoords: { lat: number; lng: number; heading?: number; speed?: number } | null;
  lastUpdatedAt: string | null;
  locationError: string | null;
}

export function LocationStatus({
  isOnline,
  lastCoords,
  lastUpdatedAt,
  locationError,
}: LocationStatusProps) {
  return (
    <Card className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-coral-soft text-brand-coral">
            <MapPin className="h-4 w-4" />
          </span>
          <h2 className="text-sm font-extrabold text-ink-primary">GPS Location Telemetry</h2>
        </div>
        <span className="text-[11px] font-semibold text-ink-muted">
          {lastUpdatedAt ? `Last sent ${new Date(lastUpdatedAt).toLocaleTimeString()}` : 'Not sent yet'}
        </span>
      </div>

      {locationError && (
        <div className="flex items-start gap-2 rounded-control border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
          <span>{locationError}</span>
        </div>
      )}

      {lastCoords ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-4 text-xs font-semibold text-ink-secondary">
            <span className="font-mono text-sm font-bold text-ink-primary">
              {formatCoordinates(lastCoords.lat, lastCoords.lng)}
            </span>
            {lastCoords.speed !== undefined && (
              <span className="inline-flex items-center gap-1">
                <Gauge className="h-3.5 w-3.5 text-brand-orange" />
                {lastCoords.speed.toFixed(1)} km/h
              </span>
            )}
            {lastCoords.heading !== undefined && (
              <span className="inline-flex items-center gap-1">
                <Compass className="h-3.5 w-3.5 text-brand-purple" />
                {Math.round(lastCoords.heading)}°
              </span>
            )}
          </div>
          {isValidCoordinate(lastCoords.lat, lastCoords.lng) && (
            <InteractiveMap
              ariaLabel="Rider live GPS map"
              heightClassName="h-56 sm:h-64"
              markers={
                [
                  {
                    id: 'rider-self',
                    kind: 'rider',
                    lat: lastCoords.lat,
                    lng: lastCoords.lng,
                    title: 'Your current location',
                    subtitle: isOnline ? 'Online · broadcasting every 5s' : 'Last known GPS reading',
                    detail: [
                      formatCoordinates(lastCoords.lat, lastCoords.lng),
                      lastCoords.speed !== undefined ? `${lastCoords.speed.toFixed(1)} km/h` : null,
                      lastUpdatedAt ? `Sent ${new Date(lastUpdatedAt).toLocaleTimeString()}` : null,
                    ]
                      .filter(Boolean)
                      .join(' · '),
                  },
                ] satisfies MapMarkerItem[]
              }
            />
          )}
        </div>
      ) : (
        <p className="text-xs text-ink-secondary">
          {isOnline
            ? 'Waiting for browser geolocation reading…'
            : 'Go online to share your live GPS location every 5 seconds and receive dispatch offers. No fake coordinates are ever sent.'}
        </p>
      )}
    </Card>
  );
}
