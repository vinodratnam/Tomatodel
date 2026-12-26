export interface RiderOfferItem {
  offer_id: string;
  order_id: string;
}

export interface RiderOffersResponse {
  offers: RiderOfferItem[];
}

export interface AcceptOfferResponse {
  offer_id: string;
  order_id: string;
  status: 'ACCEPTED';
  assignment_id: string;
}

export interface RejectOfferResponse {
  offer_id: string;
  order_id: string;
  status: 'REJECTED';
}

export type DispatchOutcome =
  | { outcome: 'offered'; offerId: string; riderId: string; attempt: number }
  | { outcome: 'retry_scheduled'; searchRetry: number }
  | { outcome: 'unassigned'; reason: 'max_attempts' | 'max_search_retries' }
  | { outcome: 'noop'; reason: string };
