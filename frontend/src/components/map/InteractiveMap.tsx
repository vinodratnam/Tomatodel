import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { AlertCircle, Loader2, MapPin } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

export type MapMarkerKind = 'restaurant' | 'rider' | 'destination';

export interface MapMarkerItem {
  id: string;
  kind: MapMarkerKind;
  lat: number;
  lng: number;
  title: string;
  subtitle?: string;
  detail?: string;
  actionLabel?: string;
  actionHref?: string;
}

interface InteractiveMapProps {
  markers: MapMarkerItem[];
  heightClassName?: string;
  emptyMessage?: string;
  ariaLabel?: string;
  /** Optional polyline route connecting points in order (e.g. restaurant -> rider -> dropoff). */
  showRouteLine?: boolean;
  /** Show compact legend below the map. */
  showLegend?: boolean;
}

export function isValidCoordinate(lat: number | undefined | null, lng: number | undefined | null): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

function createMarkerIcon(kind: MapMarkerKind): L.DivIcon {
  const styles: Record<MapMarkerKind, { bg: string; ring: string; label: string; pulse?: boolean }> = {
    restaurant: { bg: '#ff5a1f', ring: 'rgba(255,90,31,0.28)', label: 'R' },
    rider: { bg: '#7c3aed', ring: 'rgba(124,58,237,0.35)', label: 'B', pulse: true },
    destination: { bg: '#ff3b6b', ring: 'rgba(255,59,107,0.28)', label: 'D' },
  };
  const cfg = styles[kind];
  const glyph =
    kind === 'restaurant'
      ? '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m2 7 4.41-4.41A2 2 0 0 1 7.83 2h8.34a2 2 0 0 1 1.42.59L22 7"/><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><path d="M2 7h20"/></svg>'
      : kind === 'rider'
        ? '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="18.5" cy="17.5" r="3.5"/><circle cx="5.5" cy="17.5" r="3.5"/><circle cx="15" cy="5" r="1"/><path d="M12 17.5V14l-3-3 4-3 2 3h2"/></svg>'
        : '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>';

  const pulseRing = cfg.pulse
    ? `<span style="position:absolute;inset:-4px;border-radius:9999px;background:${cfg.ring};animation:ping 1.8s cubic-bezier(0,0,0.2,1) infinite;"></span>`
    : '';

  return L.divIcon({
    className: 'tomato-leaflet-icon',
    iconSize: [34, 34],
    iconAnchor: [17, 17],
    popupAnchor: [0, -18],
    html: `<div style="position:relative;width:34px;height:34px;display:flex;align-items:center;justify-content:center;">${pulseRing}<div style="position:relative;width:32px;height:32px;border-radius:9999px;background:${cfg.bg};border:2.5px solid #ffffff;box-shadow:0 4px 12px rgba(24,24,27,0.28);display:flex;align-items:center;justify-content:center;">${glyph}</div></div>`,
  });
}

function buildPopupElement(item: MapMarkerItem): HTMLElement {
  const wrapper = document.createElement('div');
  wrapper.style.minWidth = '150px';
  wrapper.style.fontFamily = '"Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif';

  const title = document.createElement('div');
  title.textContent = item.title;
  title.style.fontWeight = '800';
  title.style.fontSize = '13px';
  title.style.color = '#1c1917';
  wrapper.appendChild(title);

  if (item.subtitle) {
    const sub = document.createElement('div');
    sub.textContent = item.subtitle;
    sub.style.fontSize = '11px';
    sub.style.fontWeight = '600';
    sub.style.color = '#7c3aed';
    sub.style.marginTop = '2px';
    wrapper.appendChild(sub);
  }

  if (item.detail) {
    const detail = document.createElement('div');
    detail.textContent = item.detail;
    detail.style.fontSize = '11px';
    detail.style.color = '#57534e';
    detail.style.marginTop = '3px';
    wrapper.appendChild(detail);
  }

  if (item.actionLabel && item.actionHref) {
    const link = document.createElement('a');
    link.textContent = item.actionLabel;
    link.href = item.actionHref;
    link.style.display = 'inline-block';
    link.style.marginTop = '6px';
    link.style.fontSize = '11px';
    link.style.fontWeight = '700';
    link.style.color = '#ff5a1f';
    link.style.textDecoration = 'none';
    wrapper.appendChild(link);
  }

  return wrapper;
}

export function InteractiveMap({
  markers,
  heightClassName = 'h-72 sm:h-80',
  emptyMessage = 'No valid coordinates available to display on the map yet.',
  ariaLabel = 'Interactive location map',
  showRouteLine = false,
  showLegend = false,
}: InteractiveMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerMapRef = useRef<Map<string, L.Marker>>(new Map());
  const routeLineRef = useRef<L.Polyline | null>(null);
  const fittedIdsKeyRef = useRef<string>('');

  const [tilesLoading, setTilesLoading] = useState(true);
  const [tileError, setTileError] = useState(false);

  const validMarkers = useMemo(
    () => markers.filter((m) => isValidCoordinate(m.lat, m.lng)),
    [markers]
  );

  // Initialize Leaflet map instance once container mounts.
  useEffect(() => {
    const el = containerRef.current;
    if (!el || validMarkers.length === 0) return;

    if (!mapRef.current) {
      const first = validMarkers[0];
      const map = L.map(el, {
        center: [first.lat, first.lng],
        zoom: 13,
        scrollWheelZoom: false,
      });

      const tileLayer = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution:
          '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors',
        maxZoom: 19,
      });

      tileLayer.on('loading', () => {
        setTilesLoading(true);
      });
      tileLayer.on('load', () => {
        setTilesLoading(false);
        setTileError(false);
      });
      tileLayer.on('tileerror', () => {
        setTilesLoading(false);
        setTileError(true);
      });

      tileLayer.addTo(map);
      mapRef.current = map;
      fittedIdsKeyRef.current = '';
    }

    const map = mapRef.current;
    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            map.invalidateSize();
          })
        : null;
    resizeObserver?.observe(el);

    return () => {
      resizeObserver?.disconnect();
    };
  }, [validMarkers.length > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  // Cleanup map completely on unmount.
  useEffect(() => {
    return () => {
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
        markerMapRef.current.clear();
        routeLineRef.current = null;
        fittedIdsKeyRef.current = '';
      }
    };
  }, []);

  // Sync markers, route line, and fit bounds without hijacking zoom on every live GPS tick.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const currentMarkers = markerMapRef.current;
    const nextIds = new Set(validMarkers.map((m) => m.id));

    for (const [id, marker] of currentMarkers.entries()) {
      if (!nextIds.has(id)) {
        marker.remove();
        currentMarkers.delete(id);
      }
    }

    for (const item of validMarkers) {
      const existing = currentMarkers.get(item.id);
      if (existing) {
        existing.setLatLng([item.lat, item.lng]);
        existing.setPopupContent(buildPopupElement(item));
      } else {
        const marker = L.marker([item.lat, item.lng], {
          icon: createMarkerIcon(item.kind),
          title: item.title,
        })
          .bindPopup(buildPopupElement(item))
          .addTo(map);
        currentMarkers.set(item.id, marker);
      }
    }

    // Optional dashed route line connecting restaurant -> rider -> destination (straight-line visual guide).
    if (showRouteLine && validMarkers.length >= 2) {
      const orderRank: Record<MapMarkerKind, number> = {
        restaurant: 0,
        rider: 1,
        destination: 2,
      };
      const sorted = [...validMarkers].sort((a, b) => orderRank[a.kind] - orderRank[b.kind]);
      const latlngs: L.LatLngExpression[] = sorted.map((m) => [m.lat, m.lng]);
      if (routeLineRef.current) {
        routeLineRef.current.setLatLngs(latlngs);
      } else {
        routeLineRef.current = L.polyline(latlngs, {
          color: '#7c3aed',
          weight: 3,
          opacity: 0.65,
          dashArray: '6, 8',
        }).addTo(map);
      }
    } else if (routeLineRef.current) {
      routeLineRef.current.remove();
      routeLineRef.current = null;
    }

    const idsKey = validMarkers.map((m) => m.id).sort().join('|');
    if (validMarkers.length === 1) {
      const only = validMarkers[0];
      if (fittedIdsKeyRef.current !== idsKey) {
        map.setView([only.lat, only.lng], 15, { animate: true });
        fittedIdsKeyRef.current = idsKey;
      } else {
        map.panTo([only.lat, only.lng], { animate: true });
      }
    } else if (validMarkers.length > 1 && fittedIdsKeyRef.current !== idsKey) {
      const bounds = L.latLngBounds(validMarkers.map((m) => [m.lat, m.lng] as [number, number]));
      map.fitBounds(bounds, { padding: [40, 40], maxZoom: 15 });
      fittedIdsKeyRef.current = idsKey;
    }
  }, [validMarkers, showRouteLine]);

  if (validMarkers.length === 0) {
    return (
      <div
        className={`flex ${heightClassName} flex-col items-center justify-center gap-2 rounded-control border border-warm-border bg-warm-canvas px-4 text-center`}
      >
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-orange-soft text-brand-orange">
          <MapPin className="h-5 w-5" />
        </span>
        <p className="max-w-sm text-xs font-medium text-ink-secondary">{emptyMessage}</p>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="relative overflow-hidden rounded-control border border-warm-border bg-warm-canvas shadow-sm">
        <div
          ref={containerRef}
          aria-label={ariaLabel}
          className={`w-full ${heightClassName} z-0`}
        />

        {tilesLoading && (
          <div className="pointer-events-none absolute right-3 top-3 z-[400] inline-flex items-center gap-1.5 rounded-full border border-warm-border bg-white/95 px-2.5 py-1 text-[11px] font-semibold text-ink-secondary shadow-sm">
            <Loader2 className="h-3 w-3 animate-spin text-brand-orange" />
            <span>Loading map…</span>
          </div>
        )}

        {tileError && (
          <div className="absolute bottom-3 left-3 right-3 z-[400] flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50/95 px-3 py-2 text-[11px] font-semibold text-amber-900 shadow-sm">
            <AlertCircle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
            <span>Map tiles could not load from OpenStreetMap. Coordinates and markers remain active.</span>
          </div>
        )}
      </div>

      {showLegend && (
        <div className="flex flex-wrap items-center gap-4 text-[11px] font-semibold text-ink-secondary">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-brand-orange" />
            Restaurant
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-brand-purple" />
            Rider (live)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-brand-coral" />
            Delivery destination
          </span>
        </div>
      )}
    </div>
  );
}
