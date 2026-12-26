export interface PublicRestaurant {
  id: string;
  name: string;
  lat: number;
  lng: number;
  area: string | null;
  cuisine: string | null;
  coverImageUrl: string | null;
  logoImageUrl: string | null;
  distanceKm?: number;
}

export interface RestaurantFilterOptions {
  areas: string[];
  cuisines: string[];
}

export interface ListRestaurantsResponse {
  restaurants: PublicRestaurant[];
  total: number;
  limit: number;
  offset: number;
  filters?: RestaurantFilterOptions;
}

export interface MenuItem {
  id: string;
  restaurantId: string;
  name: string;
  description: string | null;
  price: number;
  imageUrl: string | null;
  isAvailable: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ListMenuItemsResponse {
  restaurantId: string;
  items: MenuItem[];
}

export interface CartItem {
  menuItemId: string;
  restaurantId: string;
  name: string;
  price: number;
  imageUrl: string | null;
  quantity: number;
  unavailable?: boolean;
}

export interface CartState {
  restaurant: PublicRestaurant | null;
  items: CartItem[];
}

export type AddItemResult =
  | { ok: true }
  | { ok: false; reason: 'RESTAURANT_MISMATCH' | 'MAX_QUANTITY' | 'UNAVAILABLE' };
