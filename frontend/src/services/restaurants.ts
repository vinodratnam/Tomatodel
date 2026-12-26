import {
  ListMenuItemsResponse,
  ListRestaurantsResponse,
  MenuItem,
  PublicRestaurant,
} from '../types/restaurant';
import { apiClient } from './api';

export interface FetchRestaurantsParams {
  limit?: number;
  offset?: number;
  search?: string;
  area?: string;
  cuisine?: string;
  lat?: number;
  lng?: number;
  radiusKm?: number;
}

export interface CreateMenuItemPayload {
  name: string;
  description?: string | null;
  price: number;
  imageUrl?: string | null;
  isAvailable?: boolean;
}

export interface UpdateMenuItemPayload {
  name?: string;
  description?: string | null;
  price?: number;
  imageUrl?: string | null;
  isAvailable?: boolean;
}

export async function fetchRestaurants(
  params: FetchRestaurantsParams = {}
): Promise<ListRestaurantsResponse> {
  const { limit = 50, offset = 0, search, area, cuisine, lat, lng, radiusKm } = params;
  const response = await apiClient.get<ListRestaurantsResponse>('/restaurants', {
    params: {
      limit,
      offset,
      ...(search ? { search } : {}),
      ...(area ? { area } : {}),
      ...(cuisine ? { cuisine } : {}),
      ...(lat !== undefined && lng !== undefined ? { lat, lng } : {}),
      ...(radiusKm !== undefined ? { radiusKm } : {}),
    },
  });
  return response.data;
}

export async function fetchRestaurantById(restaurantId: string): Promise<PublicRestaurant> {
  const response = await apiClient.get<PublicRestaurant>(`/restaurants/${restaurantId}`);
  return response.data;
}

export async function fetchRestaurantMenu(restaurantId: string): Promise<ListMenuItemsResponse> {
  const response = await apiClient.get<ListMenuItemsResponse>(
    `/restaurants/${restaurantId}/menu`
  );
  return response.data;
}

export async function fetchOwnRestaurantMenu(): Promise<ListMenuItemsResponse> {
  const response = await apiClient.get<ListMenuItemsResponse>('/restaurants/me/menu');
  return response.data;
}

export async function createOwnMenuItem(payload: CreateMenuItemPayload): Promise<MenuItem> {
  const response = await apiClient.post<MenuItem>('/restaurants/me/menu', payload);
  return response.data;
}

export async function updateOwnMenuItem(
  itemId: string,
  payload: UpdateMenuItemPayload
): Promise<MenuItem> {
  const response = await apiClient.patch<MenuItem>(`/restaurants/me/menu/${itemId}`, payload);
  return response.data;
}

export async function deactivateOwnMenuItem(
  itemId: string
): Promise<{ deactivated: true; item: MenuItem }> {
  const response = await apiClient.delete<{ deactivated: true; item: MenuItem }>(
    `/restaurants/me/menu/${itemId}`
  );
  return response.data;
}
