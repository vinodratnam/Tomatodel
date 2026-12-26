import { NextFunction, Request, Response } from 'express';
import { AppError } from '../../infra/errors';
import { ListOrdersQuery } from './orders.schema';
import { createOrder, getOrderById, listOrders, updateOrderStatus } from './orders.service';

export async function listOrdersHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    }

    const result = await listOrders(req.user, req.query as unknown as ListOrdersQuery);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export async function createOrderHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    }

    const idempotencyKey = req.header('Idempotency-Key');
    if (!idempotencyKey || idempotencyKey.trim().length === 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Idempotency-Key header is required');
    }

    const result = await createOrder(req.user, idempotencyKey, req.body);
    res.status(result.duplicate ? 200 : 201).json(result.order);
  } catch (err) {
    next(err);
  }
}

export async function getOrderHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    }

    const order = await getOrderById(req.user, req.params.id);
    res.status(200).json(order);
  } catch (err) {
    next(err);
  }
}

export async function updateOrderStatusHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    }

    const order = await updateOrderStatus(req.user, req.params.id, req.body);
    res.status(200).json(order);
  } catch (err) {
    next(err);
  }
}
