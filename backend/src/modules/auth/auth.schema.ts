import { UserRole } from '@prisma/client';
import { z } from 'zod';

const baseRegisterFields = {
  email: z.string().trim().toLowerCase().email('Valid email is required'),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
  name: z.string().trim().min(1, 'Name is required').max(120),
};

export const registerSchema = z.discriminatedUnion('role', [
  z.object({
    ...baseRegisterFields,
    role: z.literal(UserRole.CUSTOMER),
    phone: z.string().trim().min(5).max(20).optional(),
  }),
  z.object({
    ...baseRegisterFields,
    role: z.literal(UserRole.RESTAURANT),
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
  }),
  z.object({
    ...baseRegisterFields,
    role: z.literal(UserRole.RIDER),
    capacity: z.number().int().min(1).max(20).default(2),
  }),
]);

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email('Valid email is required'),
  password: z.string().min(1, 'Password is required'),
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().toLowerCase().email('Valid email is required'),
});

export const resetPasswordSchema = z.object({
  token: z.string().trim().min(32, 'Invalid or expired reset link').max(256),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
