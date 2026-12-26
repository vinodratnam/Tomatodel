import { z } from 'zod';

export const riderOfferParamsSchema = z.object({
  id: z.string().uuid('Valid rider UUID is required'),
  offerId: z.string().uuid('Valid offer UUID is required'),
});
