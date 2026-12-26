import { DispatchStatus, OrderStatus } from './order';

export type TrackingEventType = 'snapshot' | 'status' | 'location' | 'eta';

export type EtaStatus =
  | 'LIVE'
  | 'UNAVAILABLE_NO_RIDER'
  | 'UNAVAILABLE_STALE_RIDER'
  | 'COMPLETED';

export interface TrackingRiderLocation {
  lat: number;
  lng: number;
  heading?: number;
  speed?: number;
  lastSeenAt: string;
}

export interface TrackingSnapshotData {
  orderId: string;
  status: OrderStatus;
  dispatchStatus: DispatchStatus;
  assignedRiderId: string | null;
  rider: TrackingRiderLocation | null;
  etaSeconds: number | null;
  estimatedDeliveryAt: string | null;
  etaStatus: EtaStatus;
  distanceKm: number | null;
}

export interface TrackingLocationData {
  riderId: string;
  lat: number;
  lng: number;
  heading?: number;
  speed?: number;
  etaSeconds: number | null;
  estimatedDeliveryAt: string | null;
  etaStatus: EtaStatus;
  distanceKm: number | null;
}

export interface TrackingStatusData {
  status?: OrderStatus;
  dispatchStatus?: DispatchStatus;
  assignedRiderId?: string | null;
}

export interface TrackingEventFrame {
  id: string;
  type: TrackingEventType;
  orderId: string;
  timestamp: string;
  data: Record<string, unknown>;
}

export type TrackingConnectionState =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'error'
  | 'closed';
