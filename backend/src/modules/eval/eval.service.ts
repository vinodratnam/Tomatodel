import crypto from 'crypto';
import { UserRole } from '@prisma/client';
import { getPrisma } from '../../infra/db';
import { signAccessToken } from '../auth/jwt';
import { hashPassword } from '../auth/password';
import { CreateEvalActorsInput } from './eval.schema';
import {
  CreateEvalActorsResponse,
  EvalCustomerResponse,
  EvalRestaurantResponse,
  EvalRiderResponse,
} from './eval.types';

/**
 * Generates a small deterministic coordinate offset around `near` so seeded
 * actors are clustered nearby without collapsing onto the exact same point.
 */
function offsetNear(base: { lat: number; lng: number }, index: number): { lat: number; lng: number } {
  const angle = (index * 137.5 * Math.PI) / 180;
  const radiusDeg = 0.001 + (index % 10) * 0.0005;
  return {
    lat: Math.max(-90, Math.min(90, base.lat + Math.sin(angle) * radiusDeg)),
    lng: Math.max(-180, Math.min(180, base.lng + Math.cos(angle) * radiusDeg)),
  };
}

export async function createEvalActors(
  input: CreateEvalActorsInput
): Promise<CreateEvalActorsResponse> {
  const prisma = getPrisma();
  const runId = crypto.randomBytes(6).toString('hex');
  // Hash one random per-batch secret password outside the DB transaction to avoid slow CPU work while holding TX.
  const syntheticPasswordHash = await hashPassword(crypto.randomBytes(24).toString('hex'));

  const riders: EvalRiderResponse[] = [];
  const restaurants: EvalRestaurantResponse[] = [];
  const customers: EvalCustomerResponse[] = [];

  await prisma.$transaction(async (tx) => {
    for (let i = 0; i < input.riders; i++) {
      const email = `eval-rider-${runId}-${i}@eval.tomato.local`;
      const created = await tx.user.create({
        data: {
          email,
          passwordHash: syntheticPasswordHash,
          role: UserRole.RIDER,
          rider: {
            create: {
              name: `Eval Rider ${runId}-${i + 1}`,
              capacity: input.rider_capacity,
            },
          },
        },
        select: {
          id: true,
          email: true,
          role: true,
          rider: { select: { id: true, capacity: true } },
        },
      });

      const rider = created.rider!;
      const token = signAccessToken({
        sub: created.id,
        email: created.email,
        role: created.role,
        riderId: rider.id,
      });

      riders.push({
        id: rider.id,
        token,
        capacity: rider.capacity,
      });
    }

    for (let i = 0; i < input.restaurants; i++) {
      const email = `eval-restaurant-${runId}-${i}@eval.tomato.local`;
      const coords = offsetNear(input.near, i);
      const created = await tx.user.create({
        data: {
          email,
          passwordHash: syntheticPasswordHash,
          role: UserRole.RESTAURANT,
          restaurant: {
            create: {
              name: `Eval Restaurant ${runId}-${i + 1}`,
              lat: coords.lat,
              lng: coords.lng,
            },
          },
        },
        select: {
          id: true,
          email: true,
          role: true,
          restaurant: { select: { id: true } },
        },
      });

      const restaurant = created.restaurant!;
      const token = signAccessToken({
        sub: created.id,
        email: created.email,
        role: created.role,
        restaurantId: restaurant.id,
      });

      restaurants.push({
        id: restaurant.id,
        token,
      });
    }

    for (let i = 0; i < input.customers; i++) {
      const email = `eval-customer-${runId}-${i}@eval.tomato.local`;
      const created = await tx.user.create({
        data: {
          email,
          passwordHash: syntheticPasswordHash,
          role: UserRole.CUSTOMER,
          customer: {
            create: {
              name: `Eval Customer ${runId}-${i + 1}`,
            },
          },
        },
        select: {
          id: true,
          email: true,
          role: true,
          customer: { select: { id: true } },
        },
      });

      const customer = created.customer!;
      const token = signAccessToken({
        sub: created.id,
        email: created.email,
        role: created.role,
        customerId: customer.id,
      });

      customers.push({
        id: customer.id,
        token,
      });
    }
  });

  return { riders, restaurants, customers };
}
