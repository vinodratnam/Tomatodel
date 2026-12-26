import { DispatchStatus, OrderStatus, PaymentStatus, UserRole } from '@prisma/client';
import request from 'supertest';
import { createApp } from '../../src/app';
import { signAccessToken } from '../../src/modules/auth/jwt';
import { runGroqSupportSession } from '../../src/modules/ai-support/support.groq';
import { buildDeterministicAnswer } from '../../src/modules/ai-support/support.service';
import {
  classifyOrderDelayDeterministic,
  executeBoundSupportTool,
} from '../../src/modules/ai-support/support.tools';
import { SupportGroundedData } from '../../src/modules/ai-support/support.types';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'postgresql://tomato:tomato@localhost:5433/tomato?schema=public';
process.env.REDIS_URL = 'redis://localhost:6379';
process.env.JWT_SECRET = 'test_jwt_secret_for_unit_tests_at_least_32_chars';
process.env.PAYMENT_WEBHOOK_SECRET = 'whsec_aiopen_r2_test';

function makeGrounded(overrides?: Partial<SupportGroundedData>): SupportGroundedData {
  const base: SupportGroundedData = {
    order: {
      orderId: '11111111-1111-1111-1111-111111111111',
      status: OrderStatus.READY,
      dispatchStatus: DispatchStatus.SEARCHING,
      paymentStatus: PaymentStatus.PAID,
      total: 350,
      assignedRiderId: null,
      placedAt: new Date(Date.now() - 10 * 60_000).toISOString(),
      acceptedAt: new Date(Date.now() - 8 * 60_000).toISOString(),
      readyAt: new Date(Date.now() - 2 * 60_000).toISOString(),
      pickedUpAt: null,
      deliveredAt: null,
      cancelledAt: null,
    },
    location: {
      hasAssignedRider: false,
      riderOnline: false,
      location: null,
      etaSeconds: null,
      estimatedDeliveryAt: null,
      etaStatus: 'UNAVAILABLE_NO_RIDER',
      distanceKm: null,
    },
    timeline: { events: [] },
    delay: {
      classification: 'DISPATCH_SEARCHING',
      elapsedMinutesInStage: 2,
      reason: 'Order is ready and the system is actively matching a nearby rider (SEARCHING).',
    },
  };
  return { ...base, ...overrides };
}

describe('AI Support Unit Tests', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  describe('Deterministic delay classification & precedence', () => {
    const now = 1_700_000_000_000;
    const ago = (mins: number) => new Date(now - mins * 60_000);

    it('prioritizes ORDER_CANCELLED and ORDER_DELIVERED over everything else', () => {
      expect(
        classifyOrderDelayDeterministic({
          status: OrderStatus.CANCELLED,
          dispatchStatus: DispatchStatus.UNASSIGNED,
          paymentStatus: PaymentStatus.PENDING,
          hasAssignedRider: true,
          riderOnline: false,
          placedAt: ago(90),
          acceptedAt: null,
          readyAt: null,
          pickedUpAt: null,
          deliveredAt: null,
          cancelledAt: ago(5),
          nowMs: now,
        }).classification
      ).toBe('ORDER_CANCELLED');

      expect(
        classifyOrderDelayDeterministic({
          status: OrderStatus.DELIVERED,
          dispatchStatus: DispatchStatus.ASSIGNED,
          paymentStatus: PaymentStatus.PAID,
          hasAssignedRider: true,
          riderOnline: false,
          placedAt: ago(90),
          acceptedAt: ago(85),
          readyAt: ago(60),
          pickedUpAt: ago(55),
          deliveredAt: ago(10),
          cancelledAt: null,
          nowMs: now,
        }).classification
      ).toBe('ORDER_DELIVERED');
    });

    it('classifies all remaining delay conditions accurately using lifecycle timestamps', () => {
      expect(
        classifyOrderDelayDeterministic({
          status: OrderStatus.PLACED,
          dispatchStatus: DispatchStatus.IDLE,
          paymentStatus: PaymentStatus.PENDING,
          hasAssignedRider: false,
          riderOnline: false,
          placedAt: ago(10),
          acceptedAt: null,
          readyAt: null,
          pickedUpAt: null,
          deliveredAt: null,
          cancelledAt: null,
          nowMs: now,
        }).classification
      ).toBe('PAYMENT_PENDING');

      expect(
        classifyOrderDelayDeterministic({
          status: OrderStatus.PLACED,
          dispatchStatus: DispatchStatus.IDLE,
          paymentStatus: PaymentStatus.PAID,
          hasAssignedRider: false,
          riderOnline: false,
          placedAt: ago(6),
          acceptedAt: null,
          readyAt: null,
          pickedUpAt: null,
          deliveredAt: null,
          cancelledAt: null,
          nowMs: now,
        }).classification
      ).toBe('RESTAURANT_ACCEPT_DELAY');

      expect(
        classifyOrderDelayDeterministic({
          status: OrderStatus.ACCEPTED,
          dispatchStatus: DispatchStatus.IDLE,
          paymentStatus: PaymentStatus.PAID,
          hasAssignedRider: false,
          riderOnline: false,
          placedAt: ago(30),
          acceptedAt: ago(21),
          readyAt: null,
          pickedUpAt: null,
          deliveredAt: null,
          cancelledAt: null,
          nowMs: now,
        }).classification
      ).toBe('RESTAURANT_PREP_DELAY');

      expect(
        classifyOrderDelayDeterministic({
          status: OrderStatus.READY,
          dispatchStatus: DispatchStatus.UNASSIGNED,
          paymentStatus: PaymentStatus.PAID,
          hasAssignedRider: false,
          riderOnline: false,
          placedAt: ago(30),
          acceptedAt: ago(25),
          readyAt: ago(5),
          pickedUpAt: null,
          deliveredAt: null,
          cancelledAt: null,
          nowMs: now,
        }).classification
      ).toBe('DISPATCH_NO_RIDER_UNASSIGNED');

      expect(
        classifyOrderDelayDeterministic({
          status: OrderStatus.READY,
          dispatchStatus: DispatchStatus.SEARCHING,
          paymentStatus: PaymentStatus.PAID,
          hasAssignedRider: false,
          riderOnline: false,
          placedAt: ago(15),
          acceptedAt: ago(10),
          readyAt: ago(2),
          pickedUpAt: null,
          deliveredAt: null,
          cancelledAt: null,
          nowMs: now,
        }).classification
      ).toBe('DISPATCH_SEARCHING');

      expect(
        classifyOrderDelayDeterministic({
          status: OrderStatus.PICKED_UP,
          dispatchStatus: DispatchStatus.ASSIGNED,
          paymentStatus: PaymentStatus.PAID,
          hasAssignedRider: true,
          riderOnline: false,
          placedAt: ago(40),
          acceptedAt: ago(35),
          readyAt: ago(20),
          pickedUpAt: ago(10),
          deliveredAt: null,
          cancelledAt: null,
          nowMs: now,
        }).classification
      ).toBe('RIDER_OFFLINE_OR_STALE');

      expect(
        classifyOrderDelayDeterministic({
          status: OrderStatus.PICKED_UP,
          dispatchStatus: DispatchStatus.ASSIGNED,
          paymentStatus: PaymentStatus.PAID,
          hasAssignedRider: true,
          riderOnline: true,
          placedAt: ago(60),
          acceptedAt: ago(55),
          readyAt: ago(40),
          pickedUpAt: ago(36),
          deliveredAt: null,
          cancelledAt: null,
          nowMs: now,
        }).classification
      ).toBe('RIDER_EN_ROUTE_DELAY');

      expect(
        classifyOrderDelayDeterministic({
          status: OrderStatus.PICKED_UP,
          dispatchStatus: DispatchStatus.ASSIGNED,
          paymentStatus: PaymentStatus.PAID,
          hasAssignedRider: true,
          riderOnline: true,
          placedAt: ago(20),
          acceptedAt: ago(15),
          readyAt: ago(10),
          pickedUpAt: ago(5),
          deliveredAt: null,
          cancelledAt: null,
          nowMs: now,
        }).classification
      ).toBe('ON_TIME');
    });
  });

  describe('Strict tool binding & Groq resilience', () => {
    it('rejects unknown tools safely', () => {
      const res = executeBoundSupportTool('delete_all_orders', makeGrounded());
      expect(res.ok).toBe(false);
    });

    it('ignores hallucinated orderId from model and executes bound tool only', async () => {
      const grounded = makeGrounded();
      const mockFetch = jest
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            choices: [
              {
                message: {
                  role: 'assistant',
                  content: null,
                  tool_calls: [
                    {
                      id: 'call_1',
                      type: 'function',
                      function: {
                        name: 'get_order_status',
                        arguments: JSON.stringify({ orderId: '99999999-9999-9999-9999-999999999999' }),
                      },
                    },
                    {
                      id: 'call_2',
                      type: 'function',
                      function: { name: 'unknown_hack_tool', arguments: '{}' },
                    },
                  ],
                },
              },
            ],
          }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            choices: [
              {
                message: {
                  role: 'assistant',
                  content: JSON.stringify({ intent: 'status', closing_note: 'Thanks for your patience.' }),
                },
              },
            ],
          }),
        });

      global.fetch = mockFetch as unknown as typeof fetch;

      const result = await runGroqSupportSession({
        apiKey: 'test-key',
        model: 'llama-3.3-70b-versatile',
        question: 'Where is my order?',
        grounded,
      });

      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.toolsUsed).toEqual(['get_order_status']);
      }
      // Verify the tool response sent back to Groq contained ONLY the authorized orderId.
      const secondCallBody = JSON.parse(mockFetch.mock.calls[1][1].body);
      const toolMsg = secondCallBody.messages.find(
        (m: { role: string; tool_call_id?: string }) => m.role === 'tool' && m.tool_call_id === 'call_1'
      );
      expect(JSON.parse(toolMsg.content).orderId).toBe(grounded.order.orderId);
    });

    it('parses markdown-fenced JSON responses from Groq cleanly', async () => {
      const grounded = makeGrounded();
      global.fetch = jest.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                content: '```json\n{"intent":"eta","closing_note":"Thank you for waiting."}\n```',
              },
            },
          ],
        }),
      }) as unknown as typeof fetch;

      const result = await runGroqSupportSession({
        apiKey: 'test-key',
        model: 'llama-3.3-70b-versatile',
        question: 'When will it arrive?',
        grounded,
      });

      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.decision.intent).toBe('eta');
        expect(result.decision.closing_note).toBe('Thank you for waiting.');
      }
    });

    it('falls back cleanly with accurate reasons on timeout, HTTP 429/500, malformed JSON, and numeric/ETA hallucinations', async () => {
      const grounded = makeGrounded();

      // Timeout / abort error
      const abortErr = new Error('The operation was aborted');
      abortErr.name = 'AbortError';
      global.fetch = jest.fn().mockRejectedValueOnce(abortErr) as unknown as typeof fetch;
      expect(
        await runGroqSupportSession({
          apiKey: 'test-key',
          model: 'llama-3.3-70b-versatile',
          question: 'When?',
          grounded,
        })
      ).toEqual({ ok: false, reason: 'timeout' });

      // HTTP 429
      global.fetch = jest.fn().mockResolvedValueOnce({
        ok: false,
        status: 429,
        text: async () => 'Rate limit exceeded',
      }) as unknown as typeof fetch;
      expect(
        await runGroqSupportSession({
          apiKey: 'test-key',
          model: 'llama-3.3-70b-versatile',
          question: 'When?',
          grounded,
        })
      ).toEqual({ ok: false, reason: 'rate_limited' });

      // HTTP 500
      global.fetch = jest.fn().mockResolvedValueOnce({
        ok: false,
        status: 500,
        text: async () => 'Internal error',
      }) as unknown as typeof fetch;
      expect(
        await runGroqSupportSession({
          apiKey: 'test-key',
          model: 'llama-3.3-70b-versatile',
          question: 'When?',
          grounded,
        })
      ).toEqual({ ok: false, reason: 'api_error' });

      // Malformed JSON
      global.fetch = jest.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({ choices: [{ message: { content: 'not json at all' } }] }),
      }) as unknown as typeof fetch;
      expect(
        await runGroqSupportSession({
          apiKey: 'test-key',
          model: 'llama-3.3-70b-versatile',
          question: 'When?',
          grounded,
        })
      ).toEqual({ ok: false, reason: 'invalid_response' });

      // Unsupported numeric/ETA claim inside closing_note rejected!
      global.fetch = jest.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  intent: 'eta',
                  closing_note: 'It will arrive in 5 minutes guaranteed!',
                }),
              },
            },
          ],
        }),
      }) as unknown as typeof fetch;
      expect(
        await runGroqSupportSession({
          apiKey: 'test-key',
          model: 'llama-3.3-70b-versatile',
          question: 'When?',
          grounded,
        })
      ).toEqual({ ok: false, reason: 'invalid_response' });

      // Deterministic fallback answer never invents ETA when etaSeconds is null.
      const fallback = buildDeterministicAnswer('eta', grounded);
      expect(fallback.toLowerCase()).toContain('unavailable');
    });
  });

  describe('Auth guards', () => {
    const app = createApp();
    const riderToken = signAccessToken({
      sub: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      email: 'r@example.com',
      role: UserRole.RIDER,
      riderId: '22222222-2222-2222-2222-222222222222',
    });

    it('rejects unauthenticated and RIDER requests', async () => {
      expect(
        (
          await request(app)
            .post('/api/support/ask')
            .send({ orderId: '11111111-1111-1111-1111-111111111111', question: 'Where?' })
        ).status
      ).toBe(401);

      expect(
        (
          await request(app)
            .post('/api/support/ask')
            .set('Authorization', `Bearer ${riderToken}`)
            .send({ orderId: '11111111-1111-1111-1111-111111111111', question: 'Where?' })
        ).status
      ).toBe(403);
    });
  });
});
