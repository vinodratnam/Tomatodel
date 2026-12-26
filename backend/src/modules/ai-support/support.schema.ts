import { z } from 'zod';

export const supportAskSchema = z.object({
  orderId: z.string().uuid('Valid orderId UUID is required'),
  question: z.string().trim().min(1, 'Question is required').max(500),
});

export type SupportAskInput = z.infer<typeof supportAskSchema>;

/**
 * Strict structured output required from Groq.
 * The model selects an answer intent and an optional brief closing note only —
 * it NEVER supplies authoritative status, location, payment status, or ETA values.
 */
export const groqStructuredDecisionSchema = z.object({
  intent: z.enum(['location', 'delay', 'eta', 'status', 'general']),
  closing_note: z
    .string()
    .trim()
    .max(160)
    .optional(),
});

export type GroqStructuredDecision = z.infer<typeof groqStructuredDecisionSchema>;
