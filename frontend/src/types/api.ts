export type UserRole = 'CUSTOMER' | 'RESTAURANT' | 'RIDER' | 'ADMIN';

export interface SafeUser {
  id: string;
  email: string;
  role: UserRole;
  createdAt: string;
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
  user: SafeUser;
}

export interface MeResponse {
  user: SafeUser;
}

export interface ApiErrorEnvelope {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export interface HealthResponse {
  status: 'ok' | 'degraded';
  checks: {
    database: boolean;
    redis: boolean;
  };
  timestamp: string;
}

export type RegisterPayload =
  | {
      role: 'CUSTOMER';
      email: string;
      password: string;
      name: string;
      phone?: string;
    }
  | {
      role: 'RESTAURANT';
      email: string;
      password: string;
      name: string;
      lat: number;
      lng: number;
    }
  | {
      role: 'RIDER';
      email: string;
      password: string;
      name: string;
      capacity: number;
    };

export interface LoginPayload {
  email: string;
  password: string;
}
