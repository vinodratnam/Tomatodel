import axios from 'axios';
import {
  AlertCircle,
  Bot,
  Loader2,
  MessageSquare,
  ReceiptText,
  Send,
  Sparkles,
  Store,
  Trash2,
  User,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { OrderStatusBadge, PaymentStatusBadge } from '../components/OrderStatusBadge';
import { Badge, Button, Card, EmptyState, LoadingSpinner, PageHeader } from '../components/ui';
import { extractApiErrorMessage } from '../services/api';
import { fetchOrders } from '../services/orders';
import { askOrderSupport } from '../services/support';
import { OrderResponse } from '../types/order';
import { SupportChatMessage, SupportFallbackReason } from '../types/support';
import { formatCurrency } from '../utils/format';

const FALLBACK_REASON_LABEL: Record<SupportFallbackReason, string> = {
  missing_api_key: 'GROQ_API_KEY is not configured on the backend; using live DB rules.',
  timeout: 'AI service timed out; answered directly from live DB records.',
  rate_limited: 'AI provider rate limit hit; answered directly from live DB records.',
  api_error: 'AI provider temporarily unavailable; answered directly from live DB records.',
  invalid_response: 'AI response did not pass safety validation; used verified DB reply.',
};

const SESSION_STORAGE_KEY = 'tomato_support_chat_v1';
const MAX_QUESTION_LENGTH = 500;

const SUGGESTED_QUESTIONS = [
  'Where is my order?',
  'Why is my order late?',
  'Has my order been assigned to a rider?',
  'What is my current order status?',
];

function loadSessionMessages(): SupportChatMessage[] {
  try {
    const raw = sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed as SupportChatMessage[];
  } catch {
    return [];
  }
}

export function SupportPage() {
  const [searchParams] = useSearchParams();
  const initialOrderIdParam = searchParams.get('orderId') ?? '';

  const [orders, setOrders] = useState<OrderResponse[]>([]);
  const [ordersLoading, setOrdersLoading] = useState(true);
  const [ordersError, setOrdersError] = useState<string | null>(null);
  const [selectedOrderId, setSelectedOrderId] = useState<string>(initialOrderIdParam);

  const [messages, setMessages] = useState<SupportChatMessage[]>(() => loadSessionMessages());
  const [question, setQuestion] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    try {
      sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(messages));
    } catch {
      // Ignore storage quota errors
    }
  }, [messages]);

  const loadOrders = useCallback(async () => {
    setOrdersLoading(true);
    setOrdersError(null);
    try {
      const data = await fetchOrders({ limit: 50, offset: 0 });
      setOrders(data.orders);
      setSelectedOrderId((prev) => {
        if (prev && data.orders.some((o) => o.id === prev)) return prev;
        if (initialOrderIdParam && data.orders.some((o) => o.id === initialOrderIdParam)) {
          return initialOrderIdParam;
        }
        return data.orders[0]?.id ?? '';
      });
    } catch (err) {
      setOrdersError(extractApiErrorMessage(err));
    } finally {
      setOrdersLoading(false);
    }
  }, [initialOrderIdParam]);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  const selectedOrder = useMemo(
    () => orders.find((o) => o.id === selectedOrderId) ?? null,
    [orders, selectedOrderId]
  );

  const orderMessages = useMemo(
    () => messages.filter((m) => m.orderId === selectedOrderId),
    [messages, selectedOrderId]
  );

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [orderMessages.length, sending]);

  const handleSend = async (rawQuestion: string) => {
    const trimmed = rawQuestion.trim();
    if (!selectedOrderId) {
      setError('Please select an order first.');
      return;
    }
    if (!trimmed) {
      setError('Please enter a question.');
      return;
    }
    if (trimmed.length > MAX_QUESTION_LENGTH) {
      setError(`Question must be ${MAX_QUESTION_LENGTH} characters or fewer.`);
      return;
    }
    if (sending) return;

    setSending(true);
    setError(null);

    const userMsg: SupportChatMessage = {
      id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      role: 'user',
      text: trimmed,
      timestamp: new Date().toISOString(),
      orderId: selectedOrderId,
    };
    setMessages((prev) => [...prev, userMsg]);
    setQuestion('');

    try {
      const response = await askOrderSupport({
        orderId: selectedOrderId,
        question: trimmed,
      });

      const assistantMsg: SupportChatMessage = {
        id: `a-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        role: 'assistant',
        text: response.answer,
        timestamp: new Date().toISOString(),
        orderId: selectedOrderId,
        source: response.source,
        fallbackReason: response.fallback_reason,
        delayClassification: response.delay_classification,
        toolsUsed: response.tools_used,
      };
      setMessages((prev) => [...prev, assistantMsg]);
    } catch (err) {
      if (axios.isAxiosError(err) && err.response?.status === 429) {
        setError(
          'Rate limit reached (10 support questions per minute). Please wait a moment and try again.'
        );
      } else if (axios.isAxiosError(err) && err.response?.status === 400) {
        setError(extractApiErrorMessage(err));
      } else {
        setError(`Could not reach AI Support: ${extractApiErrorMessage(err)}`);
      }
    } finally {
      setSending(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void handleSend(question);
  };

  const handleClearOrderChat = () => {
    setMessages((prev) => prev.filter((m) => m.orderId !== selectedOrderId));
    setError(null);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="AI Order Support"
        subtitle="Ask questions about your real orders — answers are grounded strictly in live database and Redis records."
        icon={<Sparkles className="h-6 w-6" />}
        iconClassName="bg-brand-purple-soft text-brand-purple"
        badge={<Badge variant="purple">Grounded replies</Badge>}
      />

      {ordersLoading ? (
        <div className="flex min-h-[260px] items-center justify-center rounded-card border border-warm-border bg-white shadow-card">
          <LoadingSpinner label="Loading your orders..." />
        </div>
      ) : ordersError ? (
        <Card className="border-rose-200 bg-rose-50/70">
          <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
              <div>
                <h2 className="text-sm font-bold text-rose-900">Unable to load orders</h2>
                <p className="mt-0.5 text-sm text-rose-700">{ordersError}</p>
              </div>
            </div>
            <Button variant="outline" size="sm" onClick={() => void loadOrders()}>
              Try again
            </Button>
          </div>
        </Card>
      ) : orders.length === 0 ? (
        <EmptyState
          icon={<ReceiptText className="h-7 w-7" />}
          title="No orders to ask about yet"
          description="Place an order first, then come back here to ask about its status, rider location, or ETA."
          accentClassName="bg-brand-purple-soft text-brand-purple"
          action={
            <Link to="/customer">
              <Button variant="primary" size="sm" leftIcon={<Store className="h-4 w-4" />}>
                Browse restaurants
              </Button>
            </Link>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          {/* Left: Order selector */}
          <div className="space-y-4">
            <Card className="space-y-4">
              <div>
                <label
                  htmlFor="support-order-select"
                  className="mb-1.5 block text-sm font-bold text-ink-primary"
                >
                  Select an order
                </label>
                <select
                  id="support-order-select"
                  value={selectedOrderId}
                  onChange={(e) => {
                    setSelectedOrderId(e.target.value);
                    setError(null);
                  }}
                  className="w-full rounded-control border border-warm-border bg-white px-3 py-2.5 text-sm font-medium text-ink-primary outline-none transition focus:border-brand-purple focus:ring-4 focus:ring-brand-purple/15"
                >
                  {orders.map((order) => (
                    <option key={order.id} value={order.id}>
                      #{order.id.slice(0, 8)} · {order.status} · {formatCurrency(order.total)}
                    </option>
                  ))}
                </select>
              </div>

              {selectedOrder && (
                <div className="space-y-3 rounded-control border border-warm-border bg-warm-canvas p-3.5 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <OrderStatusBadge status={selectedOrder.status} />
                    <PaymentStatusBadge status={selectedOrder.paymentStatus} />
                  </div>
                  <div className="flex items-center justify-between text-xs text-ink-secondary">
                    <span>Order total</span>
                    <span className="font-extrabold text-ink-primary">
                      {formatCurrency(selectedOrder.total)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-xs text-ink-secondary">
                    <span>Dispatch</span>
                    <span className="font-semibold text-ink-primary">
                      {selectedOrder.dispatchStatus}
                    </span>
                  </div>
                  <Link
                    to={`/customer/orders/${selectedOrder.id}`}
                    className="inline-flex items-center gap-1 text-xs font-bold text-brand-orange hover:underline"
                  >
                    View order &amp; live tracking
                  </Link>
                </div>
              )}

              <div className="space-y-2 border-t border-warm-border pt-3">
                <p className="text-xs font-bold uppercase tracking-wide text-ink-muted">
                  Suggested questions
                </p>
                <div className="flex flex-col gap-2">
                  {SUGGESTED_QUESTIONS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      disabled={sending || !selectedOrderId}
                      onClick={() => void handleSend(q)}
                      className="rounded-control border border-warm-border bg-white px-3 py-2 text-left text-xs font-semibold text-ink-primary transition hover:border-brand-purple/40 hover:bg-brand-purple-soft/50 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            </Card>
          </div>

          {/* Right: Chat window */}
          <Card className="flex min-h-[480px] flex-col p-0 overflow-hidden lg:col-span-2">
            {/* Chat header */}
            <div className="flex items-center justify-between border-b border-warm-border bg-white px-5 py-3.5">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-purple-soft text-brand-purple">
                  <Bot className="h-4 w-4" />
                </span>
                <div>
                  <h2 className="text-sm font-extrabold text-ink-primary">Support Assistant</h2>
                  <p className="text-[11px] text-ink-muted">
                    Messages stay in this browser session only (no server-side chat history).
                  </p>
                </div>
              </div>

              {orderMessages.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearOrderChat}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-ink-muted transition hover:bg-rose-50 hover:text-rose-600"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Clear</span>
                </button>
              )}
            </div>

            {/* Messages area */}
            <div className="flex-1 space-y-4 overflow-y-auto bg-warm-canvas/60 px-5 py-4">
              {orderMessages.length === 0 ? (
                <div className="flex h-full min-h-[260px] flex-col items-center justify-center text-center">
                  <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-purple-soft text-brand-purple">
                    <MessageSquare className="h-6 w-6" />
                  </span>
                  <p className="text-sm font-bold text-ink-primary">
                    Ask anything about order #{selectedOrderId.slice(0, 8)}
                  </p>
                  <p className="mt-1 max-w-sm text-xs text-ink-secondary">
                    Choose a suggested question or type your own below. Every answer uses live
                    backend records.
                  </p>
                </div>
              ) : (
                orderMessages.map((msg) => {
                  const isUser = msg.role === 'user';
                  return (
                    <div
                      key={msg.id}
                      className={`flex items-start gap-2.5 ${isUser ? 'justify-end' : 'justify-start'}`}
                    >
                      {!isUser && (
                        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-purple-soft text-brand-purple">
                          <Bot className="h-4 w-4" />
                        </span>
                      )}

                      <div
                        className={`max-w-[82%] space-y-1.5 rounded-2xl px-4 py-3 text-sm shadow-sm ${
                          isUser
                            ? 'bg-brand-orange text-white'
                            : 'border border-warm-border bg-white text-ink-primary'
                        }`}
                      >
                        <p className="whitespace-pre-wrap leading-relaxed">{msg.text}</p>

                        {!isUser && (
                          <div className="space-y-1 pt-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge variant={msg.source === 'groq' ? 'purple' : 'slate'}>
                                {msg.source === 'groq' ? 'Groq AI' : 'Deterministic reply'}
                              </Badge>
                              {msg.delayClassification && (
                                <Badge variant="sky">{msg.delayClassification}</Badge>
                              )}
                            </div>
                            {msg.source === 'fallback' && msg.fallbackReason && (
                              <p className="text-[11px] font-medium text-ink-muted">
                                {FALLBACK_REASON_LABEL[msg.fallbackReason]}
                              </p>
                            )}
                          </div>
                        )}

                        <p
                          className={`text-[10px] font-medium ${
                            isUser ? 'text-white/80' : 'text-ink-muted'
                          }`}
                        >
                          {new Date(msg.timestamp).toLocaleTimeString()}
                        </p>
                      </div>

                      {isUser && (
                        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-orange-soft text-brand-orange">
                          <User className="h-4 w-4" />
                        </span>
                      )}
                    </div>
                  );
                })
              )}

              {sending && (
                <div className="flex items-center gap-2.5">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-purple-soft text-brand-purple">
                    <Bot className="h-4 w-4" />
                  </span>
                  <div className="inline-flex items-center gap-2 rounded-2xl border border-warm-border bg-white px-4 py-2.5 text-xs font-semibold text-ink-secondary shadow-sm">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-brand-purple" />
                    <span>Checking live order records…</span>
                  </div>
                </div>
              )}

              <div ref={bottomRef} />
            </div>

            {/* Error banner */}
            {error && (
              <div className="flex items-start gap-2 border-t border-rose-200 bg-rose-50 px-5 py-2.5 text-xs font-medium text-rose-800">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                <span>{error}</span>
              </div>
            )}

            {/* Input composer */}
            <form
              onSubmit={handleSubmit}
              className="flex items-end gap-2.5 border-t border-warm-border bg-white px-4 py-3"
            >
              <div className="flex-1">
                <input
                  type="text"
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  maxLength={MAX_QUESTION_LENGTH}
                  disabled={sending || !selectedOrderId}
                  placeholder="Ask about your order status, delay, or rider..."
                  aria-label="Ask a support question"
                  className="w-full rounded-control border border-warm-border bg-warm-canvas px-3.5 py-2.5 text-sm text-ink-primary placeholder:text-ink-muted outline-none transition focus:border-brand-purple focus:bg-white focus:ring-4 focus:ring-brand-purple/15 disabled:opacity-60"
                />
              </div>
              <Button
                type="submit"
                variant="accent"
                size="md"
                loading={sending}
                disabled={sending || !selectedOrderId || question.trim().length === 0}
                leftIcon={<Send className="h-4 w-4" />}
              >
                Send
              </Button>
            </form>
          </Card>
        </div>
      )}
    </div>
  );
}
