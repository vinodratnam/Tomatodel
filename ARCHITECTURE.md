# Tomato Dispatch Engine — Architecture

This document reflects the **actual implemented architecture** of the Tomato Dispatch Engine backend (Modules 1–8 and Phase 4 evaluation readiness).

---

## 1. Modular Monolith & Process Separation

One TypeScript codebase (`backend/src/`) runs as **two separate processes**:

1. **API Server (`src/server.ts`)**: Express 4 HTTP server handling REST APIs, JWT/RBAC auth, Zod validation, raw-body webhook verification, live SSE tracking streams, OpenAPI docs (`/docs`, `/docs.json`), and writing durable events to `outbox_events`. Never executes dispatch matching inside HTTP handlers.
2. **Background Worker (`src/worker.ts`)**:
   - Outbox relay (`flushPendingOutboxEvents`, polls every `1s` using `FOR UPDATE SKIP LOCKED`)
   - BullMQ workers (`dispatch-orders` and `offer-expiry`, concurrency `5` each)
   - Periodic expired-offer recovery sweep (`sweepExpiredOffers`, every `5s`)
   - Batched Redis Stream location-history flusher (`flushRiderLocationHistoryBatch`, every `15s`, batch `200`)
   - Startup reconciliation (`reconcileActiveOrderSets`) rebuilding `rider:active_orders:<riderId>` sets from PostgreSQL

```mermaid
flowchart LR
    Clients["Customers / Restaurants / Riders"] --> API["API Server (Express + SSE)"]
    API --> PG["PostgreSQL 16 (Source of Truth + Outbox)"]
    API --> Redis["Redis 7 (GEO, Streams, Pub/Sub, Rate Limit)"]
    Worker["Background Worker"] -->|"FOR UPDATE SKIP LOCKED"| PG
    Worker -->|"Enqueue & Process"| BullMQ["BullMQ (Redis)"]
    Worker -->|"GEO search / XREADGROUP / SADD"| Redis
    Redis -->|"Pub/Sub fanout"| API
    API -->|"Tool-bound intent call"| Groq["Groq API (optional fallback)"]
```

### Implemented Modules (`backend/src/modules/`)

| Module | Key Files & Responsibility |
|---|---|
| `auth` | `password.ts` (Node `crypto.scrypt` + 16-byte salt + `timingSafeEqual`), `jwt.ts` (HS256), `auth.service.ts` (transactional register, login, me) |
| `users` | Profile reads (`GET /api/users/me`, `GET /api/users/:id`) and `ADMIN` listing (`GET /api/users`) |
| `eval` | `POST /api/eval/actors` (mounted only when `ENABLE_EVAL_HOOK=true`) |
| `orders` | Idempotent `POST /api/orders` (legacy `total` + item-aware `items` with `order_items` snapshots & `Prisma.Decimal` totals), `GET /api/orders`, authorized `GET /api/orders/:id`, state machine + cancellation + `ORDER_READY` / tracking outbox inserts |
| `payments` | Raw-body HMAC-SHA256 webhook verification (`POST /api/payments/webhook`), `Prisma.Decimal` exact checks, replay/conflict dedup |
| `riders` | Atomic Lua GPS ingestion (`POST /api/riders/:id/location`), dual TTL + `ts` freshness, Redis Streams batch flush with `sample_id` dedup |
| `dispatch` | Redis GEO candidate search, locked capacity reservation, `clock_timestamp()` offer expiry/acceptance/rejection, bounded `dispatch_search_retries` & `dispatch_attempts`, BullMQ workers + DB sweep |
| `tracking` | Shared Redis Pub/Sub broker, subscribe-before-watermark SSE endpoint (`GET /api/orders/:id/track`), Haversine × `1.3` ETA model, Redis Set reconciliation |
| `ai-support` | Atomic Redis Lua rate limiter, 4 server-bound tools, deterministic delay classifier, Groq structured-intent client with deterministic template rendering & fallback |

---

## 2. PostgreSQL Data Model & Constraints

Applied migrations:
1. `20261224000000_init` — core tables, FKs, CHECK constraints, and partial unique indexes
2. `20261224010000_outbox_events` — `outbox_events` table and `OutboxStatus` enum
3. `20261224020000_rider_location_sample_id` — nullable unique `sample_id` on `rider_location_history`
4. `20261224030000_dispatch_search_retries` — `dispatch_search_retries` column + CHECK constraint on `orders`
5. `20261225000000_menu_items` — `menu_items` table (`CHECK (price > 0)`, index `(restaurant_id, is_available)`) linked to `restaurants`
6. `20261225010000_order_items` — `order_items` snapshot table (`item_name`, `unit_price`, `quantity`, `line_total`; CHECK constraints `unit_price > 0`, `1 <= quantity <= 50`, `line_total > 0`; index `(order_id)`; `order_id` CASCADE, `menu_item_id` SET NULL)

### Key Constraints & Indexes
- **`riders`**:
  - `CHECK (capacity > 0)`
  - `CHECK (reserved_count >= 0)`
  - `CHECK (active_assignments_count >= 0)`
  - `CHECK ((reserved_count + active_assignments_count) <= capacity)`
- **`orders`**:
  - `UNIQUE (customer_id, idempotency_key)` (composite idempotency)
  - `CHECK (total >= 0)`, `CHECK (dispatch_attempts >= 0)`, `CHECK (dispatch_search_retries >= 0)`
- **`order_items`**:
  - `CHECK (unit_price > 0)`, `CHECK (quantity > 0 AND quantity <= 50)`, `CHECK (line_total > 0)`
  - Index `(order_id)`
  - `menu_item_id` uses `ON DELETE SET NULL` so historical snapshots survive catalog deletions
- **`dispatch_offers`**:
  - `UNIQUE (order_id, rider_id)` (retry exclusion list; prevents re-offering same rider)
  - **Partial unique index:** `UNIQUE (order_id) WHERE status = 'PENDING'`
  - `CHECK (attempt_number >= 1)`
  - Indexes: `(rider_id, status, expires_at)` and `(status, expires_at)`
- **`order_assignments`**:
  - `UNIQUE (offer_id)`
  - **Partial unique index:** `UNIQUE (order_id) WHERE active = true` (prevents double assignment at DB layer)
- **`payment_webhook_events`**:
  - `UNIQUE (event_id)` (idempotency & replay conflict detection)
- **`rider_location_history`**:
  - `UNIQUE (sample_id)` (Redis Stream entry ID deduplication for crash-safe retries)
- **`outbox_events`**:
  - `CHECK (attempts >= 0)`
  - Index `(status, created_at ASC)` for `FOR UPDATE SKIP LOCKED` polling

---

## 3. Canonical Lock Order & Concurrency Safety

Every multi-row transaction locks rows strictly in this order to prevent deadlocks:

1. `orders` (`WHERE id = $orderId::uuid FOR UPDATE`)
2. `dispatch_offers` (`ORDER BY id ASC FOR UPDATE`)
3. `order_assignments` (`WHERE order_id = $orderId::uuid AND active = true FOR UPDATE`)
4. `riders` (`ORDER BY id ASC FOR UPDATE`)

*(Payments webhook locks `orders → payments`.)*

### Capacity Accounting (Exactly-Once)
- `reserved_count`: pending offers only.
- `active_assignments_count`: accepted, unfinished deliveries only.
- **Offer create:** guarded `reserved_count + 1` where `is_active = true AND reserved_count + active_assignments_count < capacity`.
- **Offer accept:** guarded `PENDING → ACCEPTED` (`expires_at > clock_timestamp()`), atomic transfer `reserved_count - 1` & `active_assignments_count + 1`.
- **Offer reject / expire / cancel:** guarded `PENDING → REJECTED | EXPIRED | CANCELLED`; `reserved_count - 1` runs **only** if `UPDATE` affected `1` row.
- **Order delivered / post-assignment cancel:** guarded `active = true → false`; `active_assignments_count - 1` runs **only** if `UPDATE` affected `1` row.

### Two-Counter Dispatch Job Guard
Every `dispatch-orders` job carries `{ orderId, attempt, expectedSearchRetry }`. Inside the `orders` row lock, `dispatchOrder()` requires:
- `job.expectedSearchRetry === order.dispatch_search_retries`
- `job.attempt === order.dispatch_attempts + 1`

Any mismatch returns a safe no-op, eliminating stale/duplicate retry chains.

---

## 4. Redis Responsibilities

| Key Pattern | Type | Purpose |
|---|---|---|
| `riders:geo` | Sorted Set (GEO) | Primary latest-location index for nearby rider discovery |
| `rider:state:<riderId>` | Hash (TTL `60s`) | Latest `lat`, `lng`, `ts`, `heading?`, `speed?` |
| `rider:location:buffer` | Stream (untrimmed) | Durable buffer for batched PostgreSQL `rider_location_history` persistence |
| `rider:active_orders:<riderId>` | Set | Active orders assigned to rider for fast location Pub/Sub fanout (reconciled on worker startup) |
| `tracking:order:<orderId>` | Pub/Sub channel | Live `status` and `location` SSE events per order |
| `tracking:event_seq` | Counter (`INCR`) | Global monotonic SSE event ID across all processes |
| `ratelimit:support:<userId>` | Counter (Lua, TTL `60s`) | Atomic `10 req / 60s` rate limit for `/api/support/ask` |

---

## 5. Transactional Outbox & BullMQ Event Types

`outbox_events` rows are committed inside the **same PostgreSQL transaction** as business state changes, claimed via `FOR UPDATE SKIP LOCKED`, marked `PROCESSED` only after delivery succeeds, and retried up to `10` attempts (`FAILED` thereafter).

| Outbox `event_type` | Trigger | Action |
|---|---|---|
| `ORDER_READY` | `ACCEPTED → READY` | Enqueue `dispatch-orders` (`jobId: dispatch-<orderId>-a1-s0`) |
| `DISPATCH_RETRY` | Offer rejected/expired or no rider found | Enqueue `dispatch-orders` (`jobId: dispatch-<orderId>-a<attempt>-s<searchRetry>`) |
| `OFFER_EXPIRY_SCHEDULE` | Offer created (`PENDING`) | Enqueue delayed `offer-expiry` (`jobId: expiry-<offerId>`, `delay: 30s`) |
| `TRACKING_ORDER_ACTIVATED` | Offer accepted | `SADD rider:active_orders:<riderId>` + publish `status` event |
| `TRACKING_ORDER_DEACTIVATED` | Order `DELIVERED` / `CANCELLED` | `SREM rider:active_orders:<riderId>` + publish `status` event |
| `TRACKING_STATUS_CHANGED` | Other order transitions | Publish `status` event |

---

## 6. Rider Location Ingestion & Batch Recovery

- `recordRiderLocationInRedis()` executes an **atomic Lua script**:
  - Updates `riders:geo`, `rider:state:<riderId>`, and `EXPIRE 60` **only if** `incomingTs >= currentTs` (monotonic, prevents out-of-order pings moving live location backwards).
  - Always appends the sample to `rider:location:buffer` via untrimmed `XADD` (never silently drops unacknowledged entries during DB outages).
- Worker flushes batches via `XAUTOCLAIM` (reclaims crashed workers' pending entries) + `XREADGROUP`, writes to PostgreSQL with `sample_id = streamId` and `skipDuplicates: true`, and calls `XACK` + `XDEL` **only after** DB commit succeeds.
- Dual freshness check (TTL existence + `Date.now() - ts <= 60_000`) ensures stale riders are always treated as offline and lazily pruned from `riders:geo`.

---

## 7. Realtime Tracking (SSE) & ETA

- **Auth:** Bearer header only (`?token=` rejected with `401`). Allowed for owning `CUSTOMER` or `ADMIN`.
- **Race-free connection flow:**
  1. Authorize caller (`authorizeOrderTracking`).
  2. Subscribe to Redis Pub/Sub channel and buffer incoming events.
  3. Capture global watermark (`getCurrentTrackingEventSeq()`).
  4. Read authoritative snapshot from PostgreSQL + Redis.
  5. Emit `event: snapshot` with the watermark `id`.
  6. Flush buffered events where `Number(evt.id) > Number(snapshot.id)`.
  7. Forward subsequent events directly, sending `: keepalive` every `15s`.
- **ETA model (`tracking.eta.ts`):** Straight-line Haversine distance × `1.3` urban road factor (not real road routing). Uses 2-leg + `180s` buffer before `PICKED_UP`, 1-leg after `PICKED_UP`, and returns `etaSeconds: null` (`UNAVAILABLE_NO_RIDER` / `UNAVAILABLE_STALE_RIDER`) whenever fresh rider data is absent.

---

## 8. Payment Webhook Security

- Mounted at `/api/payments/webhook` **before** global `express.json()` using `express.raw({ type: 'application/json', limit: '1mb' })`.
- Verifies `X-Signature: t=<unix>,v1=<hex>` using `HMAC-SHA256(PAYMENT_WEBHOOK_SECRET, "<t>.<rawBody>")` and `crypto.timingSafeEqual` within `PAYMENT_WEBHOOK_TOLERANCE_SECONDS` (`300s`).
- Enforces `payment_webhook_events.event_id` uniqueness + raw SHA-256 `payload_hash` integrity (`200 duplicate: true` on exact replay, `409 IDEMPOTENCY_CONFLICT` on reused event ID with different payload).
- Compares amounts strictly with `Prisma.Decimal.equals()` against both `payments.amount` and `orders.total`.

---

## 9. AI Support Grounding & Resilience

- `POST /api/support/ask` authorizes the caller against `orderId` **before** calling Groq and rate-limits via an atomic Redis Lua script (`10 req / 60s`).
- Exposes 4 allow-listed tools (`get_order_status`, `get_rider_location`, `get_order_timeline`, `classify_delay`) with empty `{}` schemas — the server ignores any model-supplied arguments.
- Deterministic delay classifier precedence: `ORDER_CANCELLED` → `ORDER_DELIVERED` → `PAYMENT_PENDING` → `RESTAURANT_ACCEPT_DELAY` / `RESTAURANT_PREP_DELAY` → `DISPATCH_NO_RIDER_UNASSIGNED` / `DISPATCH_SEARCHING` → `RIDER_OFFLINE_OR_STALE` → `RIDER_EN_ROUTE_DELAY` → `ON_TIME`.
- Groq outputs only `{ intent, closing_note? }` (any numeric digits in `closing_note` are rejected). Final factual `answer` text is always assembled deterministically from `grounded_data`. Timeouts (`8s`), non-2xx responses, invalid JSON, or missing API keys fall back cleanly with `source: 'fallback'`.

---

## 10. Error Handling & Future Improvements

- Centralized `errorHandler` maps `AppError` and `ZodError` to `{ error: { code, message, details? } }` without leaking stack traces or secrets.
- **Current production & deployment posture:** React/Vite frontend (public home, guest browsing, nearby Hyderabad area/cuisine discovery using approximate Haversine distance, customer/restaurant/rider dashboards, live SSE tracking, AI support, forgot/reset password UI) is implemented. Render Blueprint (`render.yaml` for free-tier backend infrastructure: PostgreSQL, Redis with `noeviction`, and a single `tomato-api` web service running `RUN_WORKER_IN_API=true` / `npm run start:combined` so no paid worker plan is required), Vercel SPA config (`frontend/vercel.json`), and multi-stage `backend/Dockerfile` are prepared, with `app.set('trust proxy', 1)` enabled in production for accurate proxy client IP rate limiting. Separate `start:api` and `start:worker` modes remain unchanged for local dev and scaled multi-process deployments.
- **Not yet implemented (future):** SMTP email transport wiring for password reset emails, external road-routing ETA provider, real-money payment gateway integration (currently mock/contest HMAC-SHA256 webhook only), `payment.failed` webhook handling, and automated OpenAPI generation from Zod schemas.
