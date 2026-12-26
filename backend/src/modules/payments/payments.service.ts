import crypto from 'crypto';
import { PaymentStatus, Prisma } from '@prisma/client';
import { getPrisma } from '../../infra/db';
import { AppError } from '../../infra/errors';
import { PaymentWebhookInput } from './payments.schema';
import { PaymentWebhookResponse } from './payments.types';

interface LockedOrderPaymentRow {
  id: string;
  payment_status: PaymentStatus;
  total: Prisma.Decimal;
}

interface LockedPaymentRow {
  id: string;
  order_id: string;
  amount: Prisma.Decimal;
  status: PaymentStatus;
  provider_event_id: string | null;
}

function getUniqueViolationTarget(err: unknown): string {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== 'P2002') {
    return '';
  }
  const target = err.meta?.target;
  if (Array.isArray(target)) {
    return target.join(',');
  }
  return typeof target === 'string' ? target : '';
}

function isEventIdConflict(err: unknown): boolean {
  const target = getUniqueViolationTarget(err);
  return target.includes('event_id') || target.includes('payment_webhook_events_event_id_key');
}

function isProviderEventIdConflict(err: unknown): boolean {
  const target = getUniqueViolationTarget(err);
  return (
    target.includes('provider_event_id') ||
    target.includes('payments_provider_event_id_key')
  );
}

function resolveExistingEvent(existingPayloadHash: string, incomingPayloadHash: string): PaymentWebhookResponse {
  if (existingPayloadHash !== incomingPayloadHash) {
    throw new AppError(
      409,
      'IDEMPOTENCY_CONFLICT',
      'Webhook event ID was already used with a different payload'
    );
  }
  return { received: true, duplicate: true };
}

export async function processPaymentWebhook(params: {
  rawBody: Buffer;
  input: PaymentWebhookInput;
  signatureTimestamp: number;
}): Promise<PaymentWebhookResponse> {
  const { rawBody, input, signatureTimestamp } = params;
  const prisma = getPrisma();
  const payloadHash = crypto.createHash('sha256').update(rawBody).digest('hex');
  const orderId = input.data.order_id;
  const eventId = input.id;
  const webhookAmount = new Prisma.Decimal(String(input.data.amount));

  // Fast-path replay/conflict check outside a write transaction.
  const preExisting = await prisma.paymentWebhookEvent.findUnique({
    where: { eventId },
    select: { payloadHash: true },
  });
  if (preExisting) {
    return resolveExistingEvent(preExisting.payloadHash, payloadHash);
  }

  try {
    return await prisma.$transaction(async (tx) => {
      // Canonical lock order step 1: orders
      const lockedOrders = await tx.$queryRaw<LockedOrderPaymentRow[]>`
        SELECT id, payment_status, total
        FROM orders
        WHERE id = ${orderId}::uuid
        FOR UPDATE
      `;

      if (lockedOrders.length === 0) {
        throw new AppError(404, 'NOT_FOUND', 'Order not found for payment webhook');
      }
      const order = lockedOrders[0];

      // Canonical lock order step 2: payments
      const lockedPayments = await tx.$queryRaw<LockedPaymentRow[]>`
        SELECT id, order_id, amount, status, provider_event_id
        FROM payments
        WHERE order_id = ${orderId}::uuid
        FOR UPDATE
      `;

      if (lockedPayments.length === 0 || lockedPayments[0].order_id !== order.id) {
        throw new AppError(404, 'NOT_FOUND', 'Payment record not found for order');
      }
      const payment = lockedPayments[0];

      // Strict exact financial comparison using Prisma.Decimal (no JS floating-point equality).
      const paymentAmount = new Prisma.Decimal(payment.amount);
      const orderTotal = new Prisma.Decimal(order.total);
      if (!webhookAmount.equals(paymentAmount) || !webhookAmount.equals(orderTotal)) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Payment amount does not match order total');
      }

      // If payment is already PAID, record the distinct webhook event for replay integrity
      // without repeating side effects (paid_at, provider_event_id, or order updates).
      if (payment.status === PaymentStatus.PAID) {
        await tx.paymentWebhookEvent.create({
          data: {
            eventId,
            orderId: order.id,
            eventType: input.type,
            signatureTimestamp: BigInt(signatureTimestamp),
            payloadHash,
          },
        });
        return {
          received: true,
          duplicate: true,
          orderId: order.id,
          paymentStatus: PaymentStatus.PAID,
        };
      }

      if (payment.status !== PaymentStatus.PENDING) {
        throw new AppError(
          409,
          'INVALID_STATE_TRANSITION',
          `Cannot mark payment as PAID from state ${payment.status}`
        );
      }

      if (payment.provider_event_id !== null && payment.provider_event_id !== eventId) {
        throw new AppError(
          409,
          'CONFLICT',
          'Payment is already associated with a different provider event'
        );
      }

      // Persist webhook event inside the same transaction as payment + order updates.
      await tx.paymentWebhookEvent.create({
        data: {
          eventId,
          orderId: order.id,
          eventType: input.type,
          signatureTimestamp: BigInt(signatureTimestamp),
          payloadHash,
        },
      });

      const updatedPayments = await tx.$executeRaw`
        UPDATE payments
        SET status = 'PAID',
            provider_event_id = ${eventId},
            paid_at = NOW(),
            updated_at = NOW()
        WHERE id = ${payment.id}::uuid AND status = 'PENDING'
      `;
      if (updatedPayments !== 1) {
        throw new AppError(
          409,
          'INVALID_STATE_TRANSITION',
          'Payment state changed concurrently'
        );
      }

      await tx.$executeRaw`
        UPDATE orders
        SET payment_status = 'PAID',
            updated_at = NOW()
        WHERE id = ${order.id}::uuid AND payment_status != 'PAID'
      `;

      return {
        received: true,
        duplicate: false,
        orderId: order.id,
        paymentStatus: PaymentStatus.PAID,
      };
    });
  } catch (err) {
    // Handle concurrent duplicate races OUTSIDE the aborted transaction.
    if (isEventIdConflict(err)) {
      const raced = await prisma.paymentWebhookEvent.findUnique({
        where: { eventId },
        select: { payloadHash: true },
      });
      if (raced) {
        return resolveExistingEvent(raced.payloadHash, payloadHash);
      }
      throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'Concurrent webhook event conflict');
    }

    if (isProviderEventIdConflict(err)) {
      throw new AppError(
        409,
        'CONFLICT',
        'Provider event ID is already associated with another payment'
      );
    }

    throw err;
  }
}
