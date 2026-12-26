import { OrderStatus } from '@prisma/client';

const EARTH_RADIUS_KM = 6371;
const URBAN_ROAD_FACTOR = 1.3;
const DEFAULT_CITY_SPEED_KMH = 22;
const MIN_SPEED_KMH = 5;
const MAX_SPEED_KMH = 60;
const PICKUP_BUFFER_SECONDS = 180;

export interface Coordinates {
  lat: number;
  lng: number;
}

export type EtaStatus = 'LIVE' | 'UNAVAILABLE_NO_RIDER' | 'UNAVAILABLE_STALE_RIDER' | 'COMPLETED';

export interface EtaCalculationResult {
  etaSeconds: number | null;
  estimatedDeliveryAt: string | null;
  etaStatus: EtaStatus;
  distanceKm: number | null;
}

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

/**
 * Computes straight-line great-circle distance in kilometers (Haversine formula).
 */
export function haversineDistanceKm(a: Coordinates, b: Coordinates): number {
  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);

  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

function resolveSpeedKmh(speedKmh?: number): number {
  if (speedKmh === undefined || !Number.isFinite(speedKmh) || speedKmh <= 0) {
    return DEFAULT_CITY_SPEED_KMH;
  }
  return Math.max(MIN_SPEED_KMH, Math.min(MAX_SPEED_KMH, speedKmh));
}

/**
 * Straight-line Haversine distance ETA model adjusted by an urban road factor (1.3x).
 * NOTE: This is an estimated distance-based model, NOT real road-routing navigation.
 *
 * - Before PICKED_UP: Rider -> Restaurant -> Dropoff (+ 180s pickup buffer)
 * - After PICKED_UP:  Rider -> Dropoff
 * - Offline / stale rider: returns etaSeconds: null and UNAVAILABLE_STALE_RIDER (never misleads).
 */
export function calculateOrderEta(params: {
  orderStatus: OrderStatus;
  riderLocation: (Coordinates & { speed?: number }) | null;
  hasAssignedRider: boolean;
  restaurantLocation: Coordinates;
  dropoffLocation: Coordinates;
  nowMs?: number;
}): EtaCalculationResult {
  const {
    orderStatus,
    riderLocation,
    hasAssignedRider,
    restaurantLocation,
    dropoffLocation,
  } = params;
  const nowMs = params.nowMs ?? Date.now();

  if (orderStatus === OrderStatus.DELIVERED || orderStatus === OrderStatus.CANCELLED) {
    return {
      etaSeconds: 0,
      estimatedDeliveryAt: null,
      etaStatus: 'COMPLETED',
      distanceKm: 0,
    };
  }

  if (!hasAssignedRider) {
    return {
      etaSeconds: null,
      estimatedDeliveryAt: null,
      etaStatus: 'UNAVAILABLE_NO_RIDER',
      distanceKm: null,
    };
  }

  if (!riderLocation) {
    return {
      etaSeconds: null,
      estimatedDeliveryAt: null,
      etaStatus: 'UNAVAILABLE_STALE_RIDER',
      distanceKm: null,
    };
  }

  const speedKmh = resolveSpeedKmh(riderLocation.speed);
  let totalDistanceKm: number;
  let extraBufferSeconds = 0;

  if (orderStatus === OrderStatus.PICKED_UP) {
    totalDistanceKm = haversineDistanceKm(riderLocation, dropoffLocation) * URBAN_ROAD_FACTOR;
  } else {
    const leg1 = haversineDistanceKm(riderLocation, restaurantLocation) * URBAN_ROAD_FACTOR;
    const leg2 = haversineDistanceKm(restaurantLocation, dropoffLocation) * URBAN_ROAD_FACTOR;
    totalDistanceKm = leg1 + leg2;
    extraBufferSeconds = PICKUP_BUFFER_SECONDS;
  }

  const etaSeconds = Math.max(
    1,
    Math.round((totalDistanceKm / speedKmh) * 3600 + extraBufferSeconds)
  );

  return {
    etaSeconds,
    estimatedDeliveryAt: new Date(nowMs + etaSeconds * 1000).toISOString(),
    etaStatus: 'LIVE',
    distanceKm: Number(totalDistanceKm.toFixed(2)),
  };
}
