import { getEnv } from '../../config/env';
import { AuthContext } from '../../types/express';
import { runGroqSupportSession } from './support.groq';
import { SupportAskInput } from './support.schema';
import {
  ALLOWED_SUPPORT_TOOLS,
  authorizeSupportOrder,
  loadGroundedOrderData,
} from './support.tools';
import {
  SupportAnswerIntent,
  SupportAskResponse,
  SupportFallbackReason,
  SupportGroundedData,
} from './support.types';

function inferIntentFromQuestion(question: string): SupportAnswerIntent {
  const q = question.toLowerCase();
  if (q.includes('late') || q.includes('delay') || q.includes('why')) return 'delay';
  if (q.includes('when') || q.includes('eta') || q.includes('arrive') || q.includes('long')) {
    return 'eta';
  }
  if (q.includes('where') || q.includes('location') || q.includes('track')) return 'location';
  return 'status';
}

function formatEtaSentence(grounded: SupportGroundedData): string {
  const { location } = grounded;
  if (location.etaStatus === 'COMPLETED') {
    return 'No active ETA applies because this order is complete.';
  }
  if (location.etaStatus === 'UNAVAILABLE_NO_RIDER') {
    return 'ETA is currently unavailable because no rider has been assigned yet.';
  }
  if (location.etaStatus === 'UNAVAILABLE_STALE_RIDER') {
    return 'ETA is currently unavailable because the assigned rider has no fresh location update.';
  }
  if (location.etaSeconds !== null && location.estimatedDeliveryAt) {
    const mins = Math.max(1, Math.round(location.etaSeconds / 60));
    return `Estimated arrival is approximately ${mins} minute(s) (distance-based estimate).`;
  }
  return 'ETA is currently unavailable.';
}

function formatLocationSentence(grounded: SupportGroundedData): string {
  const { location } = grounded;
  if (!location.hasAssignedRider) {
    return 'No rider is currently assigned to this order.';
  }
  if (!location.riderOnline || !location.location) {
    return 'A rider is assigned, but their latest location is currently unavailable or stale (older than 60 seconds).';
  }
  return `Your rider was last seen at (${location.location.lat.toFixed(5)}, ${location.location.lng.toFixed(5)}).`;
}

/**
 * Constructs the final factual answer STRICTLY from backend tool outputs.
 * Groq never writes raw status, location, payment status, or ETA claims directly.
 */
export function buildDeterministicAnswer(
  intent: SupportAnswerIntent,
  grounded: SupportGroundedData,
  closingNote?: string
): string {
  const { order, delay } = grounded;
  const parts: string[] = [];

  if (delay.classification === 'ORDER_CANCELLED') {
    parts.push(`Order ${order.orderId} has been cancelled.`);
  } else if (delay.classification === 'ORDER_DELIVERED') {
    parts.push(`Order ${order.orderId} has been delivered.`);
  } else if (intent === 'location') {
    parts.push(`Order status is ${order.status} (dispatch: ${order.dispatchStatus}).`);
    parts.push(formatLocationSentence(grounded));
    parts.push(formatEtaSentence(grounded));
  } else if (intent === 'eta') {
    parts.push(`Order status is ${order.status}.`);
    parts.push(formatEtaSentence(grounded));
    if (delay.classification !== 'ON_TIME') {
      parts.push(delay.reason);
    }
  } else if (intent === 'delay') {
    parts.push(`Status: ${delay.classification}. ${delay.reason}`);
    parts.push(formatEtaSentence(grounded));
  } else {
    parts.push(
      `Order ${order.orderId} is currently ${order.status} (payment: ${order.paymentStatus}, dispatch: ${order.dispatchStatus}).`
    );
    parts.push(delay.reason);
    parts.push(formatEtaSentence(grounded));
  }

  if (closingNote) {
    parts.push(closingNote);
  }

  return parts.join(' ');
}

export async function askOrderSupport(
  auth: AuthContext,
  input: SupportAskInput
): Promise<SupportAskResponse> {
  // 1. Strictly authorize access BEFORE calling Groq or loading detailed data.
  await authorizeSupportOrder(auth, input.orderId);

  // 2. Load authoritative facts strictly from PostgreSQL + Redis + Module 7 ETA.
  const grounded = await loadGroundedOrderData(input.orderId);
  const env = getEnv();
  const apiKey = env.GROQ_API_KEY?.trim();

  let fallbackReason: SupportFallbackReason = 'missing_api_key';

  if (apiKey && apiKey.length > 0 && apiKey !== 'your_groq_api_key_here') {
    const groqResult = await runGroqSupportSession({
      apiKey,
      model: env.GROQ_MODEL,
      question: input.question,
      grounded,
    });

    if (groqResult.ok) {
      return {
        answer: buildDeterministicAnswer(
          groqResult.decision.intent,
          grounded,
          groqResult.decision.closing_note
        ),
        delay_classification: grounded.delay.classification,
        tools_used:
          groqResult.toolsUsed.length > 0
            ? groqResult.toolsUsed
            : [...ALLOWED_SUPPORT_TOOLS],
        grounded_data: grounded,
        source: 'groq',
      };
    }

    fallbackReason = groqResult.reason;
  }

  // Deterministic fallback when Groq is unconfigured, times out, fails, or fails validation.
  const inferredIntent = inferIntentFromQuestion(input.question);
  return {
    answer: buildDeterministicAnswer(inferredIntent, grounded),
    delay_classification: grounded.delay.classification,
    tools_used: [...ALLOWED_SUPPORT_TOOLS],
    grounded_data: grounded,
    source: 'fallback',
    fallback_reason: fallbackReason,
  };
}
