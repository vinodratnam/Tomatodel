export interface RiderLocationResponse {
  riderId: string;
  lat: number;
  lng: number;
  heading?: number;
  speed?: number;
  recordedAt: string;
  online: true;
}

export interface RiderAvailabilityResponse {
  riderId: string;
  online: boolean;
  lat?: number;
  lng?: number;
  lastSeenAt?: string;
}

export interface LocationHistoryFlushStats {
  claimed: number;
  inserted: number;
  acknowledged: number;
  streamLength: number;
  pendingCount: number;
}
