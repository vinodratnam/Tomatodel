import { UserRole } from '@prisma/client';

export interface AccessTokenPayload {
  sub: string;
  email: string;
  role: UserRole;
  customerId?: string;
  restaurantId?: string;
  riderId?: string;
}

export interface SafeUserResponse {
  id: string;
  email: string;
  role: UserRole;
  createdAt: Date;
  customer?: { id: string; name: string; phone: string | null } | null;
  restaurant?: { id: string; name: string; lat: number; lng: number } | null;
  rider?: {
    id: string;
    name: string;
    capacity: number;
    reservedCount: number;
    activeAssignmentsCount: number;
    isActive: boolean;
  } | null;
}

export interface AuthResponse {
  token: string;
  user: SafeUserResponse;
}
