import { NextFunction, Request, Response } from 'express';
import { AppError } from '../../infra/errors';
import { updateRiderLocation } from './riders.service';

export async function updateRiderLocationHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user || !req.user.riderId) {
      throw new AppError(403, 'FORBIDDEN', 'Rider profile is required');
    }

    const targetRiderId = req.params.id;
    if (req.user.riderId !== targetRiderId) {
      throw new AppError(403, 'FORBIDDEN', 'Riders can only update their own location');
    }

    const result = await updateRiderLocation(targetRiderId, req.body);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}
