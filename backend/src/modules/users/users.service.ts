import { getPrisma } from '../../infra/db';
import { AppError } from '../../infra/errors';
import { SafeUserResponse } from '../auth/auth.types';
import { ListUsersQuery } from './users.schema';

const userProfileSelect = {
  id: true,
  email: true,
  role: true,
  createdAt: true,
  customer: {
    select: { id: true, name: true, phone: true },
  },
  restaurant: {
    select: { id: true, name: true, lat: true, lng: true },
  },
  rider: {
    select: {
      id: true,
      name: true,
      capacity: true,
      reservedCount: true,
      activeAssignmentsCount: true,
      isActive: true,
    },
  },
} as const;

export async function getUserById(userId: string): Promise<SafeUserResponse> {
  const prisma = getPrisma();
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: userProfileSelect,
  });

  if (!user) {
    throw new AppError(404, 'NOT_FOUND', 'User not found');
  }

  return user;
}

export async function listUsers(
  query: ListUsersQuery
): Promise<{ users: SafeUserResponse[]; total: number }> {
  const prisma = getPrisma();
  const where = query.role ? { role: query.role } : {};

  const [users, total] = await Promise.all([
    prisma.user.findMany({
      where,
      select: userProfileSelect,
      orderBy: { createdAt: 'desc' },
      take: query.limit,
      skip: query.offset,
    }),
    prisma.user.count({ where }),
  ]);

  return { users, total };
}
