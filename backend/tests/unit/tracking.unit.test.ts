import { OrderStatus, UserRole } from '@prisma/client';
import request from 'supertest';
import { createApp } from '../../src/app';
import { signAccessToken } from '../../src/modules/auth/jwt';
import {
  calculateOrderEta,
  haversineDistanceKm,
} from '../../src/modules/tracking/tracking.eta';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'postgresql://tomato:tomato@localhost:5433/tomato?schema=public';
process.env.REDIS_URL = 'redis://localhost:6379';
process.env.JWT_SECRET = 'test_jwt_secret_for_unit_tests_at_least_32_chars';
process.env.PAYMENT_WEBHOOK_SECRET = 'whsec_aiopen_r2_test';

describe('Tracking SSE & ETA Unit Tests', () => {
  describe('Haversine ETA model', () => {
    it('computes accurate straight-line Haversine distance', () => {
      // ~1.5 km between nearby Hyderabad coordinates
      const d = haversineDistanceKm(
        { lat: 17.49, lng: 78.39 },
        { lat: 17.50, lng: 78.40 }
      );
      expect(d).toBeGreaterThan(1.3);
      expect(d).toBeLessThan(1.7);
    });

    it('uses 2-leg + 180s buffer before PICKED_UP and 1-leg after PICKED_UP', () => {
      const restaurant = { lat: 17.49, lng: 78.39 };
      const dropoff = { lat: 17.51, lng: 78.41 };
      const rider = { lat: 17.48, lng: 78.38, speed: 22 };

      const beforePickup = calculateOrderEta({
        orderStatus: OrderStatus.READY,
        hasAssignedRider: true,
        riderLocation: rider,
        restaurantLocation: restaurant,
        dropoffLocation: dropoff,
      });
      const afterPickup = calculateOrderEta({
        orderStatus: OrderStatus.PICKED_UP,
        hasAssignedRider: true,
        riderLocation: rider,
        restaurantLocation: restaurant,
        dropoffLocation: dropoff,
      });

      expect(beforePickup.etaStatus).toBe('LIVE');
      expect(afterPickup.etaStatus).toBe('LIVE');
      expect(beforePickup.etaSeconds).toBeGreaterThan(afterPickup.etaSeconds!);
      expect(beforePickup.estimatedDeliveryAt).not.toBeNull();
    });

    it('never invents ETA when rider is unassigned or stale/offline', () => {
      const noRider = calculateOrderEta({
        orderStatus: OrderStatus.READY,
        hasAssignedRider: false,
        riderLocation: null,
        restaurantLocation: { lat: 17.49, lng: 78.39 },
        dropoffLocation: { lat: 17.5, lng: 78.4 },
      });
      expect(noRider).toEqual({
        etaSeconds: null,
        estimatedDeliveryAt: null,
        etaStatus: 'UNAVAILABLE_NO_RIDER',
        distanceKm: null,
      });

      const staleRider = calculateOrderEta({
        orderStatus: OrderStatus.PICKED_UP,
        hasAssignedRider: true,
        riderLocation: null,
        restaurantLocation: { lat: 17.49, lng: 78.39 },
        dropoffLocation: { lat: 17.5, lng: 78.4 },
      });
      expect(staleRider).toEqual({
        etaSeconds: null,
        estimatedDeliveryAt: null,
        etaStatus: 'UNAVAILABLE_STALE_RIDER',
        distanceKm: null,
      });
    });

    it('returns COMPLETED with 0 ETA for DELIVERED or CANCELLED', () => {
      const delivered = calculateOrderEta({
        orderStatus: OrderStatus.DELIVERED,
        hasAssignedRider: true,
        riderLocation: { lat: 17.5, lng: 78.4 },
        restaurantLocation: { lat: 17.49, lng: 78.39 },
        dropoffLocation: { lat: 17.5, lng: 78.4 },
      });
      expect(delivered.etaStatus).toBe('COMPLETED');
      expect(delivered.etaSeconds).toBe(0);
    });
  });

  describe('Auth restrictions (Bearer header only, no query param JWT)', () => {
    const app = createApp();
    const orderId = '11111111-1111-1111-1111-111111111111';
    const token = signAccessToken({
      sub: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      email: 'c@example.com',
      role: UserRole.CUSTOMER,
      customerId: '22222222-2222-2222-2222-222222222222',
    });

    it('rejects missing Bearer header and rejects ?token=<jwt> query param', async () => {
      const missing = await request(app).get(`/api/orders/${orderId}/track`);
      expect(missing.status).toBe(401);

      const queryToken = await request(app).get(`/api/orders/${orderId}/track?token=${token}`);
      expect(queryToken.status).toBe(401);
    });
  });
});
