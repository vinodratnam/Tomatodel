import { Prisma, UserRole } from '@prisma/client';
import { getPrisma } from '../../infra/db';
import { AppError } from '../../infra/errors';
import { AuthContext } from '../../types/express';
import {
  CreateMenuItemInput,
  ListRestaurantsQuery,
  UpdateMenuItemInput,
} from './restaurants.schema';
import {
  ListMenuItemsResponse,
  ListRestaurantsResponse,
  PublicMenuItem,
  PublicRestaurant,
} from './restaurants.types';

function formatMenuItem(row: {
  id: string;
  restaurantId: string;
  name: string;
  description: string | null;
  price: Prisma.Decimal;
  imageUrl: string | null;
  isAvailable: boolean;
  createdAt: Date;
  updatedAt: Date;
}): PublicMenuItem {
  return {
    id: row.id,
    restaurantId: row.restaurantId,
    name: row.name,
    description: row.description,
    price: Number(row.price),
    imageUrl: row.imageUrl,
    isAvailable: row.isAvailable,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function assertRestaurantAuth(auth: AuthContext): string {
  if (auth.role !== UserRole.RESTAURANT || !auth.restaurantId) {
    throw new AppError(403, 'FORBIDDEN', 'Restaurant authentication is required');
  }
  return auth.restaurantId;
}

const publicRestaurantSelect = {
  id: true,
  name: true,
  lat: true,
  lng: true,
  area: true,
  cuisine: true,
  coverImageUrl: true,
  logoImageUrl: true,
} as const;

const EARTH_RADIUS_KM = 6371;

function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(EARTH_RADIUS_KM * c * 10) / 10;
}

async function getRestaurantFilterOptions(
  prisma: ReturnType<typeof getPrisma>
): Promise<{ areas: string[]; cuisines: string[] }> {
  const [areaRows, cuisineRows] = await Promise.all([
    prisma.restaurant.findMany({
      where: { area: { not: null } },
      select: { area: true },
      distinct: ['area'],
      orderBy: { area: 'asc' },
    }),
    prisma.restaurant.findMany({
      where: { cuisine: { not: null } },
      select: { cuisine: true },
      distinct: ['cuisine'],
      orderBy: { cuisine: 'asc' },
    }),
  ]);

  return {
    areas: areaRows.map((r) => r.area).filter((v): v is string => Boolean(v)),
    cuisines: cuisineRows.map((r) => r.cuisine).filter((v): v is string => Boolean(v)),
  };
}

export async function listRestaurants(
  query: ListRestaurantsQuery
): Promise<ListRestaurantsResponse> {
  const prisma = getPrisma();
  const where: Prisma.RestaurantWhereInput = {
    ...(query.search
      ? { name: { contains: query.search, mode: 'insensitive' } }
      : {}),
    ...(query.area
      ? { area: { equals: query.area, mode: 'insensitive' } }
      : {}),
    ...(query.cuisine
      ? { cuisine: { equals: query.cuisine, mode: 'insensitive' } }
      : {}),
  };

  if ((query.lat === undefined) !== (query.lng === undefined)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Both lat and lng must be provided together');
  }

  const hasCoords = query.lat !== undefined && query.lng !== undefined;

  if (hasCoords) {
    const [allMatching, filters] = await Promise.all([
      prisma.restaurant.findMany({
        where,
        select: publicRestaurantSelect,
        orderBy: { name: 'asc' },
      }),
      getRestaurantFilterOptions(prisma),
    ]);

    const withDistance = allMatching
      .map((restaurant) => ({
        ...restaurant,
        distanceKm: haversineDistanceKm(
          query.lat!,
          query.lng!,
          restaurant.lat,
          restaurant.lng
        ),
      }))
      .filter((r) => query.radiusKm === undefined || r.distanceKm <= query.radiusKm)
      .sort((a, b) => a.distanceKm - b.distanceKm || a.name.localeCompare(b.name));

    const total = withDistance.length;
    const restaurants = withDistance.slice(query.offset, query.offset + query.limit);

    return {
      restaurants,
      total,
      limit: query.limit,
      offset: query.offset,
      filters,
    };
  }

  const [restaurants, total, filters] = await Promise.all([
    prisma.restaurant.findMany({
      where,
      select: publicRestaurantSelect,
      orderBy: { name: 'asc' },
      take: query.limit,
      skip: query.offset,
    }),
    prisma.restaurant.count({ where }),
    getRestaurantFilterOptions(prisma),
  ]);

  return {
    restaurants,
    total,
    limit: query.limit,
    offset: query.offset,
    filters,
  };
}

export async function getRestaurantById(restaurantId: string): Promise<PublicRestaurant> {
  const prisma = getPrisma();
  const restaurant = await prisma.restaurant.findUnique({
    where: { id: restaurantId },
    select: publicRestaurantSelect,
  });

  if (!restaurant) {
    throw new AppError(404, 'NOT_FOUND', 'Restaurant not found');
  }

  return restaurant;
}

export async function getRestaurantMenu(restaurantId: string): Promise<ListMenuItemsResponse> {
  const prisma = getPrisma();
  const restaurant = await prisma.restaurant.findUnique({
    where: { id: restaurantId },
    select: { id: true },
  });

  if (!restaurant) {
    throw new AppError(404, 'NOT_FOUND', 'Restaurant not found');
  }

  const rows = await prisma.menuItem.findMany({
    where: {
      restaurantId,
      isAvailable: true,
    },
    orderBy: [{ name: 'asc' }, { createdAt: 'asc' }],
  });

  return {
    restaurantId,
    items: rows.map(formatMenuItem),
  };
}

/**
 * Returns ALL menu items (including unavailable ones) for the authenticated restaurant owner.
 */
export async function getOwnRestaurantMenu(auth: AuthContext): Promise<ListMenuItemsResponse> {
  const restaurantId = assertRestaurantAuth(auth);
  const prisma = getPrisma();

  const rows = await prisma.menuItem.findMany({
    where: { restaurantId },
    orderBy: [{ name: 'asc' }, { createdAt: 'asc' }],
  });

  return {
    restaurantId,
    items: rows.map(formatMenuItem),
  };
}

export async function createOwnMenuItem(
  auth: AuthContext,
  input: CreateMenuItemInput
): Promise<PublicMenuItem> {
  const restaurantId = assertRestaurantAuth(auth);
  const prisma = getPrisma();

  const created = await prisma.menuItem.create({
    data: {
      restaurantId,
      name: input.name,
      description: input.description ?? null,
      price: new Prisma.Decimal(input.price.toFixed(2)),
      imageUrl: input.imageUrl ?? null,
      isAvailable: input.isAvailable,
    },
  });

  return formatMenuItem(created);
}

export async function updateOwnMenuItem(
  auth: AuthContext,
  itemId: string,
  input: UpdateMenuItemInput
): Promise<PublicMenuItem> {
  const restaurantId = assertRestaurantAuth(auth);
  const prisma = getPrisma();

  const existing = await prisma.menuItem.findUnique({
    where: { id: itemId },
  });

  if (!existing) {
    throw new AppError(404, 'NOT_FOUND', 'Menu item not found');
  }

  if (existing.restaurantId !== restaurantId) {
    throw new AppError(403, 'FORBIDDEN', 'You can only modify your own restaurant menu items');
  }

  const updated = await prisma.menuItem.update({
    where: { id: itemId },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.price !== undefined ? { price: new Prisma.Decimal(input.price.toFixed(2)) } : {}),
      ...(input.imageUrl !== undefined ? { imageUrl: input.imageUrl } : {}),
      ...(input.isAvailable !== undefined ? { isAvailable: input.isAvailable } : {}),
    },
  });

  return formatMenuItem(updated);
}

/**
 * Soft-deletes (deactivates) a menu item by setting isAvailable = false
 * so historical orders and order_items snapshots remain intact.
 */
export async function deactivateOwnMenuItem(
  auth: AuthContext,
  itemId: string
): Promise<{ deactivated: true; item: PublicMenuItem }> {
  const restaurantId = assertRestaurantAuth(auth);
  const prisma = getPrisma();

  const existing = await prisma.menuItem.findUnique({
    where: { id: itemId },
  });

  if (!existing) {
    throw new AppError(404, 'NOT_FOUND', 'Menu item not found');
  }

  if (existing.restaurantId !== restaurantId) {
    throw new AppError(403, 'FORBIDDEN', 'You can only remove your own restaurant menu items');
  }

  const updated = await prisma.menuItem.update({
    where: { id: itemId },
    data: { isAvailable: false },
  });

  return {
    deactivated: true,
    item: formatMenuItem(updated),
  };
}
