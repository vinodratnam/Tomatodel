import { Router } from 'express';
import { validate } from '../../middleware/validate';
import { createEvalActorsHandler } from './eval.controller';
import { createEvalActorsSchema } from './eval.schema';

export function createEvalRouter(): Router {
  const router = Router();

  router.post('/actors', validate({ body: createEvalActorsSchema }), createEvalActorsHandler);

  return router;
}
