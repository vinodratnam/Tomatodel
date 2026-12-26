import {
  OfferActionResponse,
  RiderLocationPayload,
  RiderLocationResponse,
  RiderOffersResponse,
} from '../types/rider';
import { apiClient } from './api';

export async function sendRiderLocation(
  riderId: string,
  payload: RiderLocationPayload
): Promise<RiderLocationResponse> {
  const response = await apiClient.post<RiderLocationResponse>(
    `/riders/${riderId}/location`,
    payload
  );
  return response.data;
}

export async function fetchRiderOffers(riderId: string): Promise<RiderOffersResponse> {
  const response = await apiClient.get<RiderOffersResponse>(`/riders/${riderId}/offers`);
  return response.data;
}

export async function acceptRiderOffer(
  riderId: string,
  offerId: string
): Promise<OfferActionResponse> {
  const response = await apiClient.post<OfferActionResponse>(
    `/riders/${riderId}/offers/${offerId}/accept`
  );
  return response.data;
}

export async function rejectRiderOffer(
  riderId: string,
  offerId: string
): Promise<OfferActionResponse> {
  const response = await apiClient.post<OfferActionResponse>(
    `/riders/${riderId}/offers/${offerId}/reject`
  );
  return response.data;
}
