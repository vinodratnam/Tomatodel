import { UserRole } from '@prisma/client';

export interface AuthContext {
  userId: string;
  email: string;
  role: UserRole;
  customerId?: string;
  restaurantId?: string;
  riderId?: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthContext;
    }
  }
}

export {};
