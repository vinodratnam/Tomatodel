import { DispatchStatus, OrderStatus, PaymentStatus } from './order';
import { EtaStatus } from './tracking';

export type DelayClassification =
  | 'ORDER_CANCELLED'
  | 'ORDER_DELIVERED'
  | 'PAYMENT_PENDING'
  | 'RESTAURANT_ACCEPT_DELAY'
  | 'RESTAURANT_PREP_DELAY'
  | 'DISPATCH_NO_RIDER_UNASSIGNED'
  | 'DISPATCH_SEARCHING'
  | 'RIDER_OFFLINE_OR_STALE'
  | 'RIDER_EN_ROUTE_DELAY'
  | 'ON_TIME';

export type SupportToolName =
  | 'get_order_status'
  | 'get_rider_location'
  | 'get_order_timeline'
  | 'classify_delay';

export interface SupportAskPayload {
  orderId: string;
  question: string;
}

export interface SupportGroundedOrder {
  orderId: string;
  status: OrderStatus;
  dispatchStatus: DispatchStatus;
  paymentStatus: PaymentStatus;
  total: number;
  assignedRiderId: string | null;
  placedAt: string;
  acceptedAt: string | null;
  readyAt: string | null;
  pickedUpAt: string | null;
  deliveredAt: string | null;
  cancelledAt: string | null;
}

export interface SupportGroundedLocation {
  hasAssignedRider: boolean;
  riderOnline: boolean;
  location: {
    lat: number;
    lng: number;
    heading?: number;
    speed?: number;
    lastSeenAt: string;
  } | null;
  etaSeconds: number | null;
  estimatedDeliveryAt: string | null;
  etaStatus: EtaStatus;
  distanceKm: number | null;
}

export interface SupportGroundedTimeline {
  events: Array<{
    fromStatus: OrderStatus | null;
    toStatus: OrderStatus;
    actorRole: string | null;
    reason: string | null;
    createdAt: string;
  }>;
}

export interface SupportGroundedDelay {
  classification: DelayClassification;
  elapsedMinutesInStage: number;
  reason: string;
}

export interface SupportGroundedData {
  order: SupportGroundedOrder;
  location: SupportGroundedLocation;
  timeline: SupportGroundedTimeline;
  delay: SupportGroundedDelay;
}

export type SupportFallbackReason =
  | 'missing_api_key'
  | 'timeout'
  | 'rate_limited'
  | 'api_error'
  | 'invalid_response';

export interface SupportAskResponse {
  answer: string;
  delay_classification: DelayClassification;
  tools_used: SupportToolName[];
  grounded_data: SupportGroundedData;
  source: 'groq' | 'fallback';
  fallback_reason?: SupportFallbackReason;
}

export interface SupportChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
  orderId: string;
  source?: 'groq' | 'fallback';
  fallbackReason?: SupportFallbackReason;
  delayClassification?: DelayClassification;
  toolsUsed?: SupportToolName[];
}
