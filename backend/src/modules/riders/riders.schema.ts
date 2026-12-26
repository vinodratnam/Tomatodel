import { z } from 'zod';

export const riderIdParamsSchema = z.object({
  id: z.string().uuid('Valid rider UUID is required'),
});

export const updateRiderLocationSchema = z.object({
  lat: z.number().finite().min(-90, 'lat must be >= -90').max(90, 'lat must be <= 90'),
  lng: z.number().finite().min(-180, 'lng must be >= -180').max(180, 'lng must be <= 180'),
  heading: z.number().finite().min(0, 'heading must be >= 0').max(360, 'heading must be <= 360').optional(),
  speed: z.number().finite().min(0, 'speed must be >= 0').max(300, 'speed must be <= 300').optional(),
});

export type UpdateRiderLocationInput = z.infer<typeof updateRiderLocationSchema>;
