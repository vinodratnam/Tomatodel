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

export interface PublicMenuItem {
  id: string;
  restaurantId: string;
  name: string;
  description: string | null;
  price: number;
  imageUrl: string | null;
  isAvailable: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface ListMenuItemsResponse {
  restaurantId: string;
  items: PublicMenuItem[];
}
