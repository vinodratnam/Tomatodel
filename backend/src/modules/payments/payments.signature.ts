import crypto from 'crypto';
import { AppError } from '../../infra/errors';
import { ParsedSignatureHeader } from './payments.types';

const HEX_SHA256_REGEX = /^[0-9a-f]{64}$/;

/**
 * Parses `X-Signature: t=<unix_seconds>,v1=<hex_hmac_sha256>`.
 * Rejects missing, duplicate, or malformed parts with 401 INVALID_SIGNATURE.
 */
export function parseSignatureHeader(headerValue: string | undefined): ParsedSignatureHeader {
  if (!headerValue || headerValue.trim().length === 0) {
    throw new AppError(401, 'INVALID_SIGNATURE', 'Missing X-Signature header');
  }

  const parts = headerValue.split(',').map((p) => p.trim());
  let timestampStr: string | undefined;
  let signatureHex: string | undefined;

  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) {
      throw new AppError(401, 'INVALID_SIGNATURE', 'Malformed X-Signature header');
    }
    const key = part.slice(0, eqIdx).trim();
    const value = part.slice(eqIdx + 1).trim();

    if (key === 't') {
      if (timestampStr !== undefined) {
        throw new AppError(401, 'INVALID_SIGNATURE', 'Duplicate timestamp in X-Signature header');
      }
      timestampStr = value;
    } else if (key === 'v1') {
      if (signatureHex !== undefined) {
        throw new AppError(401, 'INVALID_SIGNATURE', 'Duplicate v1 signature in X-Signature header');
      }
      signatureHex = value.toLowerCase();
    }
  }

  if (!timestampStr || !/^\d+$/.test(timestampStr)) {
    throw new AppError(401, 'INVALID_SIGNATURE', 'Invalid timestamp in X-Signature header');
  }

  const timestamp = Number.parseInt(timestampStr, 10);
  if (!Number.isSafeInteger(timestamp) || timestamp <= 0) {
    throw new AppError(401, 'INVALID_SIGNATURE', 'Invalid timestamp in X-Signature header');
  }

  if (!signatureHex || !HEX_SHA256_REGEX.test(signatureHex)) {
    throw new AppError(401, 'INVALID_SIGNATURE', 'Invalid v1 signature format in X-Signature header');
  }

  return { timestamp, signatureHex };
}

/**
 * Computes HMAC-SHA256(secret, "<t>.<rawBody>") as lowercase hex.
 */
export function computeWebhookSignature(
  secret: string,
  timestamp: number,
  rawBody: Buffer
): string {
  return crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.`)
    .update(rawBody)
    .digest('hex');
}

/**
 * Verifies raw-body HMAC-SHA256 signature and timestamp freshness using timing-safe comparison.
 * Returns the verified unix timestamp for persistence/audit.
 */
export function verifyWebhookSignature(params: {
  headerValue: string | undefined;
  rawBody: Buffer;
  secret: string;
  toleranceSeconds: number;
  nowUnixSeconds?: number;
}): number {
  const { headerValue, rawBody, secret, toleranceSeconds } = params;
  const nowUnix = params.nowUnixSeconds ?? Math.floor(Date.now() / 1000);

  const { timestamp, signatureHex } = parseSignatureHeader(headerValue);

  if (Math.abs(nowUnix - timestamp) > toleranceSeconds) {
    throw new AppError(401, 'INVALID_SIGNATURE', 'Webhook signature timestamp outside tolerance');
  }

  const expectedHex = computeWebhookSignature(secret, timestamp, rawBody);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const providedBuf = Buffer.from(signatureHex, 'hex');

  if (
    expectedBuf.length !== providedBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, providedBuf)
  ) {
    throw new AppError(401, 'INVALID_SIGNATURE', 'Invalid webhook signature');
  }

  return timestamp;
}
