import { NextFunction, Request, Response } from 'express';
import { AppError } from '../../infra/errors';
import { askOrderSupport } from './support.service';

export async function supportAskHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    }

    const result = await askOrderSupport(req.user, req.body);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}
