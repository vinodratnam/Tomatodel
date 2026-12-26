import { TrackingEventFrame } from '../types/tracking';
import { getStoredToken } from '../utils/storage';
import { API_BASE_URL } from './api';

export interface StreamOrderTrackingOptions {
  orderId: string;
  signal: AbortSignal;
  onOpen?: () => void;
  onEvent: (frame: TrackingEventFrame) => void;
  onError?: (error: Error, statusCode?: number) => void;
}

/**
 * Parses a single raw SSE frame block (lines separated by `\n`).
 * Comment lines starting with `:` (e.g. `: keepalive`) are ignored.
 */
function parseSseBlock(block: string): TrackingEventFrame | null {
  const lines = block.split(/\r?\n/);
  const dataLines: string[] = [];

  for (const line of lines) {
    if (!line || line.startsWith(':')) continue;
    if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trimStart());
    }
  }

  if (dataLines.length === 0) return null;

  try {
    const parsed = JSON.parse(dataLines.join('\n')) as TrackingEventFrame;
    if (parsed && typeof parsed === 'object' && typeof parsed.type === 'string') {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Opens a Bearer-authenticated SSE stream using fetch() + ReadableStream.
 * Never uses native EventSource or query-parameter JWT tokens.
 */
export async function streamOrderTracking({
  orderId,
  signal,
  onOpen,
  onEvent,
  onError,
}: StreamOrderTrackingOptions): Promise<void> {
  const token = getStoredToken();
  if (!token) {
    onError?.(new Error('Authentication token missing'), 401);
    return;
  }

  const response = await fetch(`${API_BASE_URL}/orders/${orderId}/track`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'text/event-stream',
    },
    signal,
    cache: 'no-store',
  });

  if (!response.ok) {
    let message = `Tracking stream failed (HTTP ${response.status})`;
    try {
      const json = (await response.json()) as { error?: { message?: string } };
      if (json?.error?.message) {
        message = json.error.message;
      }
    } catch {
      // Ignore non-JSON error body
    }
    const err = new Error(message);
    onError?.(err, response.status);
    return;
  }

  if (!response.body) {
    onError?.(new Error('Streaming response body unavailable in this browser'));
    return;
  }

  onOpen?.();

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });

      // Split on blank line separating SSE frames (\n\n or \r\n\r\n).
      const parts = buffer.split(/\r?\n\r?\n/);
      buffer = parts.pop() ?? '';

      for (const block of parts) {
        const frame = parseSseBlock(block);
        if (frame) {
          onEvent(frame);
        }
      }
    }

    // Flush any trailing buffered frame if stream closed without trailing blank line.
    if (buffer.trim()) {
      const frame = parseSseBlock(buffer);
      if (frame) onEvent(frame);
    }
  } finally {
    reader.releaseLock();
  }
}
