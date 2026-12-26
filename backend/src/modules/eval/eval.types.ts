export interface EvalRiderResponse {
  id: string;
  token: string;
  capacity: number;
}

export interface EvalRestaurantResponse {
  id: string;
  token: string;
}

export interface EvalCustomerResponse {
  id: string;
  token: string;
}

export interface CreateEvalActorsResponse {
  riders: EvalRiderResponse[];
  restaurants: EvalRestaurantResponse[];
  customers: EvalCustomerResponse[];
}
