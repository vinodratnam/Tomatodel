import { OrderStatus, PaymentStatus, UserRole } from '@prisma/client';
import request from 'supertest';
import { createApp } from '../../src/app';
import { AppError } from '../../src/infra/errors';
import { signAccessToken } from '../../src/modules/auth/jwt';
import { createOrderSchema } from '../../src/modules/orders/orders.schema';
import { computeOrderRequestHash } from '../../src/modules/orders/orders.service';
import { assertLegalOrderTransition } from '../../src/modules/orders/orders.stateMachine';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'postgresql://tomato:tomato@localhost:5433/tomato?schema=public';
process.env.REDIS_URL = 'redis://localhost:6379';
process.env.JWT_SECRET = 'test_jwt_secret_for_unit_tests_at_least_32_chars';
process.env.PAYMENT_WEBHOOK_SECRET = 'whsec_aiopen_r2_test';

describe('Orders Unit Tests', () => {
  describe('Canonical request hash', () => {
    it('produces identical hash for equivalent payloads with different decimal precision', () => {
      const h1 = computeOrderRequestHash({
        restaurantId: '11111111-1111-1111-1111-111111111111',
        total: 250,
        dropoffLat: 17.49,
        dropoffLng: 78.39,
      });
      const h2 = computeOrderRequestHash({
        restaurantId: '11111111-1111-1111-1111-111111111111',
        total: 250.0,
        dropoffLat: 17.49,
        dropoffLng: 78.39,
      });
      expect(h1).toBe(h2);
    });

    it('produces different hash when total or dropoff changes', () => {
      const h1 = computeOrderRequestHash({
        restaurantId: '11111111-1111-1111-1111-111111111111',
        total: 250,
        dropoffLat: 17.49,
        dropoffLng: 78.39,
      });
      const h2 = computeOrderRequestHash({
        restaurantId: '11111111-1111-1111-1111-111111111111',
        total: 300,
        dropoffLat: 17.49,
        dropoffLng: 78.39,
      });
      expect(h1).not.toBe(h2);
    });

    it('produces identical hash for equivalent item-aware payloads regardless of order or duplicate entries', () => {
      const itemA = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
      const itemB = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
      const h1 = computeOrderRequestHash({
        restaurantId: '11111111-1111-1111-1111-111111111111',
        items: [
          { menuItemId: itemB, quantity: 2 },
          { menuItemId: itemA, quantity: 1 },
        ],
        dropoffLat: 17.49,
        dropoffLng: 78.39,
      });
      const h2 = computeOrderRequestHash({
        restaurantId: '11111111-1111-1111-1111-111111111111',
        items: [
          { menuItemId: itemA, quantity: 1 },
          { menuItemId: itemB, quantity: 1 },
          { menuItemId: itemB, quantity: 1 },
        ],
        dropoffLat: 17.49,
        dropoffLng: 78.39,
      });
      expect(h1).toBe(h2);
    });

    it('produces different hash when item quantities change', () => {
      const itemA = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
      const h1 = computeOrderRequestHash({
        restaurantId: '11111111-1111-1111-1111-111111111111',
        items: [{ menuItemId: itemA, quantity: 1 }],
        dropoffLat: 17.49,
        dropoffLng: 78.39,
      });
      const h2 = computeOrderRequestHash({
        restaurantId: '11111111-1111-1111-1111-111111111111',
        items: [{ menuItemId: itemA, quantity: 2 }],
        dropoffLat: 17.49,
        dropoffLng: 78.39,
      });
      expect(h1).not.toBe(h2);
    });
  });

  describe('createOrderSchema validation', () => {
    const restaurantId = '11111111-1111-1111-1111-111111111111';
    const menuItemId = '22222222-2222-2222-2222-222222222222';

    it('accepts valid item-aware payload without total', () => {
      const parsed = createOrderSchema.safeParse({
        restaurantId,
        items: [{ menuItemId, quantity: 2 }],
        dropoffLat: 17.49,
        dropoffLng: 78.39,
      });
      expect(parsed.success).toBe(true);
    });

    it('accepts valid item-aware payload with optional total', () => {
      const parsed = createOrderSchema.safeParse({
        restaurantId,
        items: [{ menuItemId, quantity: 2 }],
        total: 100,
        dropoffLat: 17.49,
        dropoffLng: 78.39,
      });
      expect(parsed.success).toBe(true);
    });

    it('rejects empty items array', () => {
      const parsed = createOrderSchema.safeParse({
        restaurantId,
        items: [],
        dropoffLat: 17.49,
        dropoffLng: 78.39,
      });
      expect(parsed.success).toBe(false);
    });

    it('rejects invalid item quantities (0, 51, 1.5)', () => {
      for (const quantity of [0, 51, 1.5]) {
        const parsed = createOrderSchema.safeParse({
          restaurantId,
          items: [{ menuItemId, quantity }],
          dropoffLat: 17.49,
          dropoffLng: 78.39,
        });
        expect(parsed.success).toBe(false);
      }
    });

    it('rejects payload with neither items nor total', () => {
      const parsed = createOrderSchema.safeParse({
        restaurantId,
        dropoffLat: 17.49,
        dropoffLng: 78.39,
      });
      expect(parsed.success).toBe(false);
    });
  });

  describe('Order state machine & cancellation rules', () => {
    it('blocks PLACED -> ACCEPTED when paymentStatus is not PAID', () => {
      expect(() =>
        assertLegalOrderTransition({
          fromStatus: OrderStatus.PLACED,
          toStatus: OrderStatus.ACCEPTED,
          paymentStatus: PaymentStatus.PENDING,
          actorRole: UserRole.RESTAURANT,
          isOrderCustomer: false,
          isOrderRestaurant: true,
          isAssignedRider: false,
        })
      ).toThrow(AppError);

      try {
        assertLegalOrderTransition({
          fromStatus: OrderStatus.PLACED,
          toStatus: OrderStatus.ACCEPTED,
          paymentStatus: PaymentStatus.PENDING,
          actorRole: UserRole.RESTAURANT,
          isOrderCustomer: false,
          isOrderRestaurant: true,
          isAssignedRider: false,
        });
      } catch (err) {
        expect((err as AppError).statusCode).toBe(409);
        expect((err as AppError).code).toBe('PAYMENT_REQUIRED');
      }
    });

    it('rejects illegal transitions with 409 INVALID_STATE_TRANSITION', () => {
      try {
        assertLegalOrderTransition({
          fromStatus: OrderStatus.PLACED,
          toStatus: OrderStatus.READY,
          paymentStatus: PaymentStatus.PAID,
          actorRole: UserRole.RESTAURANT,
          isOrderCustomer: false,
          isOrderRestaurant: true,
          isAssignedRider: false,
        });
        fail('Expected error');
      } catch (err) {
        expect((err as AppError).statusCode).toBe(409);
        expect((err as AppError).code).toBe('INVALID_STATE_TRANSITION');
      }
    });

    it('enforces cancellation role permissions', () => {
      // Customer can cancel PLACED
      expect(() =>
        assertLegalOrderTransition({
          fromStatus: OrderStatus.PLACED,
          toStatus: OrderStatus.CANCELLED,
          paymentStatus: PaymentStatus.PENDING,
          actorRole: UserRole.CUSTOMER,
          isOrderCustomer: true,
          isOrderRestaurant: false,
          isAssignedRider: false,
        })
      ).not.toThrow();

      // Customer cannot cancel READY
      expect(() =>
        assertLegalOrderTransition({
          fromStatus: OrderStatus.READY,
          toStatus: OrderStatus.CANCELLED,
          paymentStatus: PaymentStatus.PAID,
          actorRole: UserRole.CUSTOMER,
          isOrderCustomer: true,
          isOrderRestaurant: false,
          isAssignedRider: false,
        })
      ).toThrow(AppError);

      // Restaurant cannot cancel PICKED_UP
      expect(() =>
        assertLegalOrderTransition({
          fromStatus: OrderStatus.PICKED_UP,
          toStatus: OrderStatus.CANCELLED,
          paymentStatus: PaymentStatus.PAID,
          actorRole: UserRole.RESTAURANT,
          isOrderCustomer: false,
          isOrderRestaurant: true,
          isAssignedRider: false,
        })
      ).toThrow(AppError);

      // Admin can cancel PICKED_UP
      expect(() =>
        assertLegalOrderTransition({
          fromStatus: OrderStatus.PICKED_UP,
          toStatus: OrderStatus.CANCELLED,
          paymentStatus: PaymentStatus.PAID,
          actorRole: UserRole.ADMIN,
          isOrderCustomer: false,
          isOrderRestaurant: false,
          isAssignedRider: false,
        })
      ).not.toThrow();

      // Nobody can cancel DELIVERED
      expect(() =>
        assertLegalOrderTransition({
          fromStatus: OrderStatus.DELIVERED,
          toStatus: OrderStatus.CANCELLED,
          paymentStatus: PaymentStatus.PAID,
          actorRole: UserRole.ADMIN,
          isOrderCustomer: false,
          isOrderRestaurant: false,
          isAssignedRider: false,
        })
      ).toThrow(AppError);
    });
  });

  describe('HTTP route guards (Supertest)', () => {
    const app = createApp();
    const customerToken = signAccessToken({
      sub: '11111111-1111-1111-1111-111111111111',
      email: 'c@example.com',
      role: UserRole.CUSTOMER,
      customerId: '22222222-2222-2222-2222-222222222222',
    });
    const restaurantToken = signAccessToken({
      sub: '33333333-3333-3333-3333-333333333333',
      email: 'r@example.com',
      role: UserRole.RESTAURANT,
      restaurantId: '44444444-4444-4444-4444-444444444444',
    });

    it('returns 400 VALIDATION_ERROR when Idempotency-Key header is missing', async () => {
      const res = await request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${customerToken}`)
        .send({
          restaurantId: '44444444-4444-4444-4444-444444444444',
          total: 199.5,
          dropoffLat: 17.49,
          dropoffLng: 78.39,
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('returns 403 FORBIDDEN when non-CUSTOMER calls POST /api/orders', async () => {
      const res = await request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${restaurantToken}`)
        .set('Idempotency-Key', 'key-123')
        .send({
          restaurantId: '44444444-4444-4444-4444-444444444444',
          total: 199.5,
          dropoffLat: 17.49,
          dropoffLng: 78.39,
        });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });
  });
});
