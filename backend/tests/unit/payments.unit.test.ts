import { AppError } from '../../src/infra/errors';
import { paymentWebhookSchema } from '../../src/modules/payments/payments.schema';
import {
  computeWebhookSignature,
  parseSignatureHeader,
  verifyWebhookSignature,
} from '../../src/modules/payments/payments.signature';

const SECRET = 'whsec_aiopen_r2_test';

describe('Payments Webhook Unit Tests', () => {
  describe('Signature parsing & HMAC-SHA256 verification', () => {
    it('verifies a valid raw-body signature within tolerance', () => {
      const now = 1700000000;
      const rawBody = Buffer.from('{"id":"evt_1","type":"payment.succeeded","data":{"order_id":"11111111-1111-1111-1111-111111111111","amount":500.00}}');
      const sig = computeWebhookSignature(SECRET, now, rawBody);

      const verifiedTimestamp = verifyWebhookSignature({
        headerValue: `t=${now},v1=${sig}`,
        rawBody,
        secret: SECRET,
        toleranceSeconds: 300,
        nowUnixSeconds: now + 30,
      });

      expect(verifiedTimestamp).toBe(now);
    });

    it('rejects tampered body (even whitespace difference) with 401 INVALID_SIGNATURE', () => {
      const now = 1700000000;
      const original = Buffer.from('{"id":"evt_1","amount":500}');
      const tampered = Buffer.from('{ "id":"evt_1","amount":500}');
      const sig = computeWebhookSignature(SECRET, now, original);

      try {
        verifyWebhookSignature({
          headerValue: `t=${now},v1=${sig}`,
          rawBody: tampered,
          secret: SECRET,
          toleranceSeconds: 300,
          nowUnixSeconds: now,
        });
        fail('Expected INVALID_SIGNATURE error');
      } catch (err) {
        expect(err).toBeInstanceOf(AppError);
        expect((err as AppError).statusCode).toBe(401);
        expect((err as AppError).code).toBe('INVALID_SIGNATURE');
      }
    });

    it('rejects signature computed with wrong secret', () => {
      const now = 1700000000;
      const rawBody = Buffer.from('{"id":"evt_1"}');
      const sig = computeWebhookSignature('wrong_secret', now, rawBody);

      expect(() =>
        verifyWebhookSignature({
          headerValue: `t=${now},v1=${sig}`,
          rawBody,
          secret: SECRET,
          toleranceSeconds: 300,
          nowUnixSeconds: now,
        })
      ).toThrow(AppError);
    });

    it('rejects missing and malformed X-Signature headers', () => {
      expect(() => parseSignatureHeader(undefined)).toThrow(AppError);
      expect(() => parseSignatureHeader('')).toThrow(AppError);
      expect(() => parseSignatureHeader('invalid')).toThrow(AppError);
      expect(() => parseSignatureHeader('t=abc,v1=' + 'a'.repeat(64))).toThrow(AppError);
      expect(() => parseSignatureHeader('t=1700000000,v1=short')).toThrow(AppError);
      expect(() =>
        parseSignatureHeader(`t=1700000000,t=1700000001,v1=${'a'.repeat(64)}`)
      ).toThrow(AppError);
    });

    it('rejects expired and far-future timestamps outside tolerance', () => {
      const now = 1700000000;
      const rawBody = Buffer.from('{"id":"evt_1"}');
      const sigOld = computeWebhookSignature(SECRET, now - 301, rawBody);
      const sigFuture = computeWebhookSignature(SECRET, now + 301, rawBody);

      expect(() =>
        verifyWebhookSignature({
          headerValue: `t=${now - 301},v1=${sigOld}`,
          rawBody,
          secret: SECRET,
          toleranceSeconds: 300,
          nowUnixSeconds: now,
        })
      ).toThrow(AppError);

      expect(() =>
        verifyWebhookSignature({
          headerValue: `t=${now + 301},v1=${sigFuture}`,
          rawBody,
          secret: SECRET,
          toleranceSeconds: 300,
          nowUnixSeconds: now,
        })
      ).toThrow(AppError);
    });
  });

  describe('Zod webhook payload schema', () => {
    it('accepts valid payment.succeeded payload with number or decimal string', () => {
      expect(
        paymentWebhookSchema.safeParse({
          id: 'evt_ok_1',
          type: 'payment.succeeded',
          data: { order_id: '11111111-1111-1111-1111-111111111111', amount: 500.0 },
        }).success
      ).toBe(true);

      expect(
        paymentWebhookSchema.safeParse({
          id: 'evt_ok_2',
          type: 'payment.succeeded',
          data: { order_id: '11111111-1111-1111-1111-111111111111', amount: '19.99' },
        }).success
      ).toBe(true);
    });

    it('rejects unsupported event types, negative amounts, and >2 decimal places', () => {
      expect(
        paymentWebhookSchema.safeParse({
          id: 'evt_bad_1',
          type: 'payment.refunded',
          data: { order_id: '11111111-1111-1111-1111-111111111111', amount: 100 },
        }).success
      ).toBe(false);

      expect(
        paymentWebhookSchema.safeParse({
          id: 'evt_bad_2',
          type: 'payment.succeeded',
          data: { order_id: '11111111-1111-1111-1111-111111111111', amount: -5 },
        }).success
      ).toBe(false);

      expect(
        paymentWebhookSchema.safeParse({
          id: 'evt_bad_3',
          type: 'payment.succeeded',
          data: { order_id: '11111111-1111-1111-1111-111111111111', amount: 10.123 },
        }).success
      ).toBe(false);
    });
  });
});
