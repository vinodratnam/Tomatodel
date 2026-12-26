export interface RiderLocationPayload {
  lat: number;
  lng: number;
  heading?: number;
  speed?: number;
}

export interface RiderLocationResponse {
  riderId: string;
  lat: number;
  lng: number;
  online: boolean;
  ttlSeconds: number;
  recordedAt: string;
  streamId: string;
}

export interface RiderOfferItem {
  offer_id: string;
  order_id: string;
}

export interface RiderOffersResponse {
  offers: RiderOfferItem[];
}

export interface OfferActionResponse {
  offerId?: string;
  orderId?: string;
  status?: string;
  assignmentId?: string;
}
