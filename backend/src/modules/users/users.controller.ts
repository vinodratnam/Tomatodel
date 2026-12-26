import { UserRole } from '@prisma/client';
import { NextFunction, Request, Response } from 'express';
import { AppError } from '../../infra/errors';
import { ListUsersQuery } from './users.schema';
import { getUserById, listUsers } from './users.service';

export async function getMeHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    }
    const user = await getUserById(req.user.userId);
    res.status(200).json({ user });
  } catch (err) {
    next(err);
  }
}

export async function getUserByIdHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    }

    const targetId = req.params.id;
    const isSelf = req.user.userId === targetId;
    const isAdmin = req.user.role === UserRole.ADMIN;

    if (!isSelf && !isAdmin) {
      throw new AppError(403, 'FORBIDDEN', 'You may only access your own user profile');
    }

    const user = await getUserById(targetId);
    res.status(200).json({ user });
  } catch (err) {
    next(err);
  }
}

export async function listUsersHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await listUsers(req.query as unknown as ListUsersQuery);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}
