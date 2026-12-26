import { SupportAskPayload, SupportAskResponse } from '../types/support';
import { apiClient } from './api';

export async function askOrderSupport(
  payload: SupportAskPayload
): Promise<SupportAskResponse> {
  const response = await apiClient.post<SupportAskResponse>('/support/ask', payload);
  return response.data;
}
