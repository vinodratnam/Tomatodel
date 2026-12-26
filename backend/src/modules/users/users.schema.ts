import { UserRole } from '@prisma/client';
import { z } from 'zod';

export const userIdParamsSchema = z.object({
  id: z.string().uuid('Valid user UUID is required'),
});

export const listUsersQuerySchema = z.object({
  role: z.nativeEnum(UserRole).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export type ListUsersQuery = z.infer<typeof listUsersQuerySchema>;
