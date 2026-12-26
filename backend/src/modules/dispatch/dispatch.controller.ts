import { NextFunction, Request, Response } from 'express';
import { AppError } from '../../infra/errors';
import { acceptOffer, getRiderOffers, rejectOffer } from './dispatch.service';

export async function getRiderOffersHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user || !req.user.riderId) {
      throw new AppError(403, 'FORBIDDEN', 'Rider profile is required');
    }
    if (req.user.riderId !== req.params.id) {
      throw new AppError(403, 'FORBIDDEN', 'Riders can only view their own offers');
    }

    const result = await getRiderOffers(req.params.id);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export async function acceptOfferHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user || !req.user.riderId) {
      throw new AppError(403, 'FORBIDDEN', 'Rider profile is required');
    }
    if (req.user.riderId !== req.params.id) {
      throw new AppError(403, 'FORBIDDEN', 'Riders can only accept their own offers');
    }

    const result = await acceptOffer(req.params.id, req.params.offerId);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export async function rejectOfferHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user || !req.user.riderId) {
      throw new AppError(403, 'FORBIDDEN', 'Rider profile is required');
    }
    if (req.user.riderId !== req.params.id) {
      throw new AppError(403, 'FORBIDDEN', 'Riders can only reject their own offers');
    }

    const result = await rejectOffer(req.params.id, req.params.offerId);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}
