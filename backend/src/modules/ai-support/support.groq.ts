import { logger } from '../../infra/logger';
import {
  GroqStructuredDecision,
  groqStructuredDecisionSchema,
} from './support.schema';
import { executeBoundSupportTool } from './support.tools';
import {
  SupportFallbackReason,
  SupportGroundedData,
  SupportToolName,
} from './support.types';

const GROQ_CHAT_COMPLETIONS_URL = 'https://api.groq.com/openai/v1/chat/completions';
const DEFAULT_TIMEOUT_MS = 8_000;
const MAX_TOOL_ROUNDS = 3;

const GROQ_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'get_order_status',
      description: 'Retrieves authoritative status, dispatch status, payment status, and lifecycle timestamps for the authorized order.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_rider_location',
      description: 'Retrieves live rider coordinates (if fresh), online status, and distance-based ETA for the authorized order.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_order_timeline',
      description: 'Retrieves chronological status history events for the authorized order.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'classify_delay',
      description: 'Runs the deterministic operational delay classifier for the authorized order.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
];

const SYSTEM_PROMPT = [
  'You are the Tomato order support intent classifier.',
  'Use the provided tools to inspect the authorized order facts.',
  'After calling tools, respond with ONLY a JSON object matching:',
  '{"intent":"location|delay|eta|status|general","closing_note":"optional brief polite note without numbers, times, coordinates, or order statuses"}',
  'Do not invent order status, coordinates, payment status, or ETA.',
].join(' ');

interface GroqToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}

interface GroqMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: GroqToolCall[];
  tool_call_id?: string;
}

interface GroqChatResponse {
  choices?: Array<{
    message?: {
      role?: string;
      content?: string | null;
      tool_calls?: GroqToolCall[];
    };
  }>;
}

function isSafeClosingNote(note: string | undefined): boolean {
  if (!note) return true;
  // Reject any digits so Groq cannot sneak fabricated ETAs, coordinates, prices, or durations into closing_note.
  return !/\d/.test(note);
}

function extractJsonObject(raw: string): unknown {
  const trimmed = raw.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    // Handle models that wrap JSON inside ```json ... ``` markdown fences.
    const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
    if (fenced?.[1]) {
      return JSON.parse(fenced[1].trim());
    }
    throw new Error('Model response did not contain valid JSON');
  }
}

export type GroqSessionResult =
  | { ok: true; decision: GroqStructuredDecision; toolsUsed: SupportToolName[] }
  | { ok: false; reason: SupportFallbackReason };

export async function runGroqSupportSession(params: {
  apiKey: string;
  model: string;
  question: string;
  grounded: SupportGroundedData;
  timeoutMs?: number;
}): Promise<GroqSessionResult> {
  const { apiKey, model, question, grounded } = params;
  const timeoutMs = params.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const toolsUsed = new Set<SupportToolName>();

  const messages: GroqMessage[] = [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: question },
  ];

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    let response: Response;
    try {
      response = await fetch(GROQ_CHAT_COMPLETIONS_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages,
          tools: GROQ_TOOLS,
          tool_choice: 'auto',
          temperature: 0,
        }),
        signal: controller.signal,
      });
    } catch (err) {
      const isTimeout = err instanceof Error && err.name === 'AbortError';
      logger.warn({ err, round, isTimeout }, 'Groq API request failed or timed out; using deterministic fallback');
      return { ok: false, reason: isTimeout ? 'timeout' : 'api_error' };
    } finally {
      clearTimeout(timer);
    }

    if (!response.ok) {
      let bodyPreview = '';
      try {
        bodyPreview = (await response.text()).slice(0, 300);
      } catch {
        // ignore unreadable error body
      }
      logger.warn(
        { status: response.status, round, bodyPreview },
        'Groq API returned non-2xx; using deterministic fallback'
      );
      return {
        ok: false,
        reason: response.status === 429 ? 'rate_limited' : 'api_error',
      };
    }

    let payload: GroqChatResponse;
    try {
      payload = (await response.json()) as GroqChatResponse;
    } catch (err) {
      logger.warn({ err, round }, 'Groq API returned invalid JSON; using deterministic fallback');
      return { ok: false, reason: 'invalid_response' };
    }

    const assistantMsg = payload?.choices?.[0]?.message;
    if (!assistantMsg) {
      return { ok: false, reason: 'invalid_response' };
    }

    const toolCalls = assistantMsg.tool_calls;
    if (Array.isArray(toolCalls) && toolCalls.length > 0) {
      messages.push({
        role: 'assistant',
        content: assistantMsg.content ?? null,
        tool_calls: toolCalls,
      });

      for (const call of toolCalls) {
        // Strictly ignore any model-supplied arguments (including hallucinated orderIds).
        const toolResult = executeBoundSupportTool(call.function?.name ?? '', grounded);
        if (!toolResult.ok) {
          logger.warn({ toolName: call.function?.name }, 'Rejected disallowed/unknown tool call from model');
          messages.push({
            role: 'tool',
            tool_call_id: call.id,
            content: JSON.stringify({ error: toolResult.error }),
          });
          continue;
        }

        toolsUsed.add(toolResult.tool);
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          content: JSON.stringify(toolResult.result),
        });
      }
      continue;
    }

    if (typeof assistantMsg.content !== 'string' || assistantMsg.content.trim().length === 0) {
      return { ok: false, reason: 'invalid_response' };
    }

    let rawDecision: unknown;
    try {
      rawDecision = extractJsonObject(assistantMsg.content);
    } catch {
      logger.warn('Groq final message was not valid JSON; using deterministic fallback');
      return { ok: false, reason: 'invalid_response' };
    }

    const parsed = groqStructuredDecisionSchema.safeParse(rawDecision);
    if (!parsed.success || !isSafeClosingNote(parsed.data.closing_note)) {
      logger.warn('Groq structured response failed validation; using deterministic fallback');
      return { ok: false, reason: 'invalid_response' };
    }

    return {
      ok: true,
      decision: parsed.data,
      toolsUsed: Array.from(toolsUsed),
    };
  }

  logger.warn('Groq exceeded max tool-calling rounds; using deterministic fallback');
  return { ok: false, reason: 'invalid_response' };
}
