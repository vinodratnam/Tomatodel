import { NextFunction, Request, Response } from 'express';
import { getEnv } from '../../config/env';
import { getPrisma } from '../../infra/db';
import { AppError } from '../../infra/errors';
import { paymentWebhookSchema } from './payments.schema';
import { processPaymentWebhook } from './payments.service';
import { computeWebhookSignature, verifyWebhookSignature } from './payments.signature';

export async function paymentWebhookHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!Buffer.isBuffer(req.body)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Expected raw JSON request body');
    }

    const rawBody = req.body;
    const env = getEnv();

    // Verify HMAC-SHA256 signature and timestamp freshness BEFORE parsing JSON.
    const signatureTimestamp = verifyWebhookSignature({
      headerValue: req.header('X-Signature'),
      rawBody,
      secret: env.PAYMENT_WEBHOOK_SECRET,
      toleranceSeconds: env.PAYMENT_WEBHOOK_TOLERANCE_SECONDS,
    });

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid JSON webhook payload');
    }

    const input = paymentWebhookSchema.parse(parsedJson);

    const result = await processPaymentWebhook({
      rawBody,
      input,
      signatureTimestamp,
    });

    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

/**
 * Development-only mock payment simulation.
 * Strictly requires NODE_ENV=development AND ENABLE_DEV_PAYMENT_SIM=true.
 * Derives amount from PostgreSQL, signs a real HMAC-SHA256 webhook payload on the server,
 * verifies it with verifyWebhookSignature(), and executes processPaymentWebhook().
 * Never exposes PAYMENT_WEBHOOK_SECRET.
 */
export async function devPayOrderHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const env = getEnv();
    if (env.NODE_ENV !== 'development' || !env.ENABLE_DEV_PAYMENT_SIM) {
      throw new AppError(404, 'NOT_FOUND', 'Route not found');
    }

    if (!req.user || !req.user.customerId) {
      throw new AppError(403, 'FORBIDDEN', 'Customer authentication is required');
    }

    const orderId = String(req.body.orderId);
    const prisma = getPrisma();
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      select: { id: true, customerId: true, total: true },
    });

    if (!order) {
      throw new AppError(404, 'NOT_FOUND', 'Order not found');
    }

    if (order.customerId !== req.user.customerId) {
      throw new AppError(403, 'FORBIDDEN', 'You can only pay for your own orders');
    }

    // Deterministic event ID per order ensures exact idempotency on repeated dev clicks.
    const rawBodyString = JSON.stringify({
      id: `dev_pay_${order.id}`,
      type: 'payment.succeeded',
      data: {
        order_id: order.id,
        amount: order.total.toFixed(2),
      },
    });
    const rawBody = Buffer.from(rawBodyString, 'utf8');
    const nowUnix = Math.floor(Date.now() / 1000);
    const sig = computeWebhookSignature(env.PAYMENT_WEBHOOK_SECRET, nowUnix, rawBody);
    const headerValue = `t=${nowUnix},v1=${sig}`;

    // Reuse the EXACT same verification + webhook processing service.
    const signatureTimestamp = verifyWebhookSignature({
      headerValue,
      rawBody,
      secret: env.PAYMENT_WEBHOOK_SECRET,
      toleranceSeconds: env.PAYMENT_WEBHOOK_TOLERANCE_SECONDS,
    });
    const validatedInput = paymentWebhookSchema.parse(JSON.parse(rawBodyString));

    const result = await processPaymentWebhook({
      rawBody,
      input: validatedInput,
      signatureTimestamp,
    });

    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}
