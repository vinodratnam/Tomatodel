import { PaymentStatus } from '@prisma/client';

export interface ParsedSignatureHeader {
  timestamp: number;
  signatureHex: string;
}

export interface PaymentWebhookResponse {
  received: true;
  duplicate: boolean;
  orderId?: string;
  paymentStatus?: PaymentStatus;
}
