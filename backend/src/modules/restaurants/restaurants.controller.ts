import { NextFunction, Request, Response } from 'express';
import { AppError } from '../../infra/errors';
import { ListRestaurantsQuery } from './restaurants.schema';
import {
  createOwnMenuItem,
  deactivateOwnMenuItem,
  getOwnRestaurantMenu,
  getRestaurantById,
  getRestaurantMenu,
  listRestaurants,
  updateOwnMenuItem,
} from './restaurants.service';

export async function listRestaurantsHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await listRestaurants(req.query as unknown as ListRestaurantsQuery);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export async function getRestaurantHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurant = await getRestaurantById(req.params.id);
    res.status(200).json(restaurant);
  } catch (err) {
    next(err);
  }
}

export async function getRestaurantMenuHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const menu = await getRestaurantMenu(req.params.id);
    res.status(200).json(menu);
  } catch (err) {
    next(err);
  }
}

export async function getOwnMenuHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    const menu = await getOwnRestaurantMenu(req.user);
    res.status(200).json(menu);
  } catch (err) {
    next(err);
  }
}

export async function createOwnMenuItemHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    const item = await createOwnMenuItem(req.user, req.body);
    res.status(201).json(item);
  } catch (err) {
    next(err);
  }
}

export async function updateOwnMenuItemHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    const item = await updateOwnMenuItem(req.user, req.params.itemId, req.body);
    res.status(200).json(item);
  } catch (err) {
    next(err);
  }
}

export async function deactivateOwnMenuItemHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    const result = await deactivateOwnMenuItem(req.user, req.params.itemId);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}
