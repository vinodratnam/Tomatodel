import { z } from 'zod';

export const restaurantIdParamsSchema = z.object({
  id: z.string().uuid('Valid restaurant UUID is required'),
});

export const menuItemIdParamsSchema = z.object({
  itemId: z.string().uuid('Valid menu item UUID is required'),
});

export const listRestaurantsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
  search: z.string().trim().min(1).max(120).optional(),
  area: z.string().trim().min(1).max(80).optional(),
  cuisine: z.string().trim().min(1).max(80).optional(),
  lat: z.coerce.number().finite().min(-90).max(90).optional(),
  lng: z.coerce.number().finite().min(-180).max(180).optional(),
  radiusKm: z.coerce.number().finite().positive().max(100).optional(),
});

const priceSchema = z
  .union([
    z.number().finite().positive('Price must be positive').max(100_000),
    z
      .string()
      .trim()
      .regex(/^\d+(\.\d{1,2})?$/, 'Price must be a valid positive decimal with up to 2 decimals'),
  ])
  .transform((val) => Number(val))
  .refine((val) => Number.isFinite(val) && val > 0 && val <= 100_000, {
    message: 'Price must be greater than 0 and at most 100000',
  })
  .refine((val) => {
    const str = String(val);
    const decimals = str.split('.')[1];
    return !decimals || decimals.length <= 2;
  }, 'Price must have at most 2 decimal places');

const imageUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .refine(
    (val) =>
      val.startsWith('/') ||
      val.startsWith('https://') ||
      val.startsWith('http://'),
    'imageUrl must be a valid http(s) URL or root-relative path'
  );

export const createMenuItemSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(120),
  description: z.string().trim().max(500).nullable().optional(),
  price: priceSchema,
  imageUrl: imageUrlSchema.nullable().optional(),
  isAvailable: z.boolean().default(true),
});

export const updateMenuItemSchema = z
  .object({
    name: z.string().trim().min(1, 'Name cannot be empty').max(120).optional(),
    description: z.string().trim().max(500).nullable().optional(),
    price: priceSchema.optional(),
    imageUrl: imageUrlSchema.nullable().optional(),
    isAvailable: z.boolean().optional(),
  })
  .refine(
    (data) =>
      data.name !== undefined ||
      data.description !== undefined ||
      data.price !== undefined ||
      data.imageUrl !== undefined ||
      data.isAvailable !== undefined,
    { message: 'At least one field must be provided for update' }
  );

export type ListRestaurantsQuery = z.infer<typeof listRestaurantsQuerySchema>;
export type CreateMenuItemInput = z.infer<typeof createMenuItemSchema>;
export type UpdateMenuItemInput = z.infer<typeof updateMenuItemSchema>;
