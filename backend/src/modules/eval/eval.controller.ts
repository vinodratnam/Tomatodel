import { NextFunction, Request, Response } from 'express';
import { createEvalActors } from './eval.service';

export async function createEvalActorsHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await createEvalActors(req.body);
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
}
