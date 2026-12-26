# Tomato Dispatch Engine

Production-style food delivery dispatch backend built for the **India AI Open Contest — Backend Engineer Evaluation**, designed to reliably handle city-scale order dispatch (~50,000 orders/day) with strong PostgreSQL concurrency guarantees.

---

## 1. Key Features

- **Idempotent Order Creation & Item Snapshots:** `POST /api/orders` requires `Idempotency-Key`, enforces composite uniqueness `(customer_id, idempotency_key)`, hashes canonical payloads with SHA-256, and handles concurrent duplicate races safely (`200` on exact replay, `409 IDEMPOTENCY_CONFLICT` on mismatch). Supports both the legacy contest contract (`{ restaurantId, total, dropoffLat, dropoffLng }`) and the additive item-aware contract (`{ restaurantId, items: [{ menuItemId, quantity }], dropoffLat, dropoffLng, total? }`) with immutable `order_items` snapshots and server-calculated `Prisma.Decimal` totals.
- **Strict Order Lifecycle & Cancellation:** Enforces `PLACED → ACCEPTED → READY → PICKED_UP → DELIVERED` plus role-based `CANCELLED` transitions, payment gating before `ACCEPTED`, and chronological `order_status_history`.
- **Transactional Outbox Pattern:** All durable post-commit triggers (`ORDER_READY`, `DISPATCH_RETRY`, `OFFER_EXPIRY_SCHEDULE`, `TRACKING_ORDER_ACTIVATED`, `TRACKING_ORDER_DEACTIVATED`, `TRACKING_STATUS_CHANGED`) are persisted atomically inside PostgreSQL and relayed reliably to BullMQ / Redis with `FOR UPDATE SKIP LOCKED`.
- **HMAC-SHA256 Payment Webhooks:** `POST /api/payments/webhook` verifies raw-body signatures (`X-Signature: t=<unix>,v1=<hex>`) using `crypto.timingSafeEqual`, checks timestamp tolerance, prevents replays/conflicts via SHA-256 raw payload hashes, and validates amounts with exact `Prisma.Decimal` precision.
- **Redis GEO Rider Location Ingestion:** `POST /api/riders/:id/location` runs an atomic Redis Lua script (`GEOADD` + monotonic `HSET` + `EXPIRE 60` + untrimmed `XADD`). Riders inactive >60s are automatically treated as offline and pruned. Historical pings are batch-flushed via Redis Streams consumer groups with `XAUTOCLAIM` crash recovery and unique `sample_id` deduplication.
- **Concurrent Asynchronous Dispatch:** Separate BullMQ workers match `READY` orders to the nearest eligible fresh rider, reserve capacity atomically, create 30-second offers, enforce `clock_timestamp()` after acquiring row locks, exclude previously offered riders, bound retries via persistent `dispatch_search_retries` and `dispatch_attempts`, and transition exhausted orders to `UNASSIGNED`.
- **Realtime Tracking (SSE) & ETA:** `GET /api/orders/:id/track` uses Bearer-header authentication only, subscribes to Redis Pub/Sub **before** reading the snapshot watermark to eliminate initial race loss, streams global monotonic Redis `INCR` event IDs, sends `: keepalive` heartbeats every `15s`, and computes straight-line Haversine × `1.3` ETA.
- **Grounded AI Order Support:** `POST /api/support/ask` integrates Groq (`llama-3.3-70b-versatile`) with 4 server-bound read-only tools, strict JSON intent validation, deterministic template rendering (Groq never overrides facts), an atomic Redis Lua rate limiter (`10 req / 60s`), and automatic deterministic fallback.
- **Evaluation Hook & OpenAPI Docs:** `POST /api/eval/actors` (gated by `ENABLE_EVAL_HOOK=true`) plus Swagger UI at `/docs` and OpenAPI `3.0.3` JSON at `/docs.json`.

---

## 2. Technology Stack

| Layer | Technology |
|---|---|
| Backend Runtime | Node.js, TypeScript (`strict: true`), Express 4 |
| Database | PostgreSQL 16, Prisma ORM 6 |
| Queue & Realtime | Redis 7, Redis GEO, Redis Streams, Redis Pub/Sub, BullMQ 5 |
| Auth & Validation | JWT (`HS256`), Node `crypto.scrypt`, Zod |
| API Docs & Logging | Swagger UI (`swagger-ui-express`), OpenAPI 3.0.3, Pino |
| AI Support | Groq API (`llama-3.3-70b-versatile`) via native `fetch` |
| Testing | Jest, ts-jest, Supertest, standalone load simulator |
| Infrastructure | Docker Compose (PostgreSQL + Redis) |

---

## 3. Architecture Overview

Tomato is a **modular monolith** with two separate runtime processes sharing one TypeScript codebase:

1. **API Server (`backend/src/server.ts`)**: Handles REST requests, JWT/RBAC auth, Zod validation, SSE tracking streams, Swagger docs (`/docs`), and writes durable events to PostgreSQL `outbox_events`. No dispatch matching executes inside HTTP handlers.
2. **Background Worker (`backend/src/worker.ts`)**: Runs the transactional outbox relay, BullMQ workers (`dispatch-orders`, `offer-expiry`), 5s expired-offer DB recovery sweep, 15s Redis Stream location history batch flusher, and startup active-order Redis Set reconciliation.

```text
Customers / Restaurants / Riders
        │
        ▼
  API Server (Express + SSE) ──► PostgreSQL (source of truth + outbox_events)
        │                                ▲
        │ Pub/Sub + GEO + Streams        │ TX + row locks
        ▼                                │
      Redis ◄──────────────► Background Worker (BullMQ + Outbox Relay)
```

See [ARCHITECTURE.md](file:///c:/Users/vinod/OneDrive/Projects/Tomato/ARCHITECTURE.md) for the complete schema, lock order, concurrency invariants, and failure-recovery design.

---

## 4. Prerequisites

- Node.js `20+` (tested on `v24.19.0`)
- npm `10+` (tested on `11.17.0`)
- Docker Desktop (for local PostgreSQL 16 and Redis 7)

---

## 5. Setup & Running Locally

### 5.1 Environment Configuration
Copy `.env.example` to `.env` (and `backend/.env` for Prisma CLI commands) and set your values:

```powershell
Copy-Item .env.example .env
Copy-Item .env.example backend\.env
```

Key environment variables (defined in [.env.example](file:///c:/Users/vinod/OneDrive/Projects/Tomato/.env.example)):

| Variable | Purpose | Default / Example |
|---|---|---|
| `PORT` | API server port | `3000` |
| `DATABASE_URL` | PostgreSQL connection string (host port `5433` maps to container `5432`) | `postgresql://tomato:tomato@localhost:5433/tomato?schema=public` |
| `REDIS_URL` | Redis connection string | `redis://localhost:6379` |
| `JWT_SECRET` | HS256 signing secret (never commit real secrets) | required |
| `JWT_EXPIRES_IN` | Token expiration | `24h` |
| `PAYMENT_WEBHOOK_SECRET` | HMAC-SHA256 webhook verification secret | required (set in `.env`) |
| `PAYMENT_WEBHOOK_TOLERANCE_SECONDS` | Max webhook signature timestamp skew | `300` |
| `DISPATCH_OFFER_TTL_SECONDS` | Offer expiration window | `30` |
| `DISPATCH_SEARCH_RADIUS_KM` | Redis GEO search radius | `5` |
| `DISPATCH_MAX_ATTEMPTS` | Max rider offers per order | `5` |
| `DISPATCH_RETRY_BACKOFF_MS` | Delay between no-rider search retries | `5000` |
| `RIDER_LOCATION_TTL_SECONDS` | Rider offline freshness threshold | `60` |
| `RIDER_HISTORY_FLUSH_INTERVAL_MS` | Stream batch flush interval | `15000` |
| `RIDER_HISTORY_BATCH_SIZE` | Max samples per DB batch insert | `200` |
| `GROQ_API_KEY` | Optional Groq API key (falls back deterministically when absent) | optional |
| `GROQ_MODEL` | Groq model name | `llama-3.3-70b-versatile` |
| `ENABLE_EVAL_HOOK` | Mounts `POST /api/eval/actors` when `true` | `false` |
| `ENABLE_DEV_PAYMENT_SIM` | Mounts `POST /api/payments/dev/pay` (also requires `NODE_ENV=development`) | `false` |

### 5.2 Start PostgreSQL & Redis (Docker Compose)
```powershell
docker compose up -d
docker compose ps
```

### 5.3 Install Dependencies, Migrate Database & Verify Connectivity
```powershell
npm --prefix backend install
npm --prefix backend run prisma:generate
npm --prefix backend run prisma:migrate:deploy
npm --prefix backend run check:infra
```

### 5.4 Run API Server & Background Worker (Separate Processes)
```powershell
# Terminal 1 — API Server
npm --prefix backend run dev:api

# Terminal 2 — Background Worker
npm --prefix backend run dev:worker
```

Production build & start:
```powershell
npm --prefix backend run build
npm --prefix backend run start:api
npm --prefix backend run start:worker
```

---

## 6. API Documentation (Swagger / OpenAPI)

With the API server running:
- **Swagger UI:** `http://localhost:3000/docs`
- **OpenAPI 3.0.3 JSON:** `http://localhost:3000/docs.json`

All **23 implemented operations** are documented, including exact request/response schemas, restaurant & menu discovery, order history, error codes, evaluation contracts, SSE headers/events, HMAC-SHA256 webhook signature format, and the dev-only payment simulator.

---

## 7. Authentication & Roles

All protected routes require `Authorization: Bearer <jwt>` (query-parameter tokens are rejected).

| Role | Permitted Operations |
|---|---|
| `CUSTOMER` | Create orders (`POST /api/orders`), view own orders, cancel own `PLACED`/`ACCEPTED` orders, subscribe to own SSE tracking stream, query AI Support for own orders |
| `RESTAURANT` | View own orders, accept paid orders (`PLACED → ACCEPTED`), mark `READY`, cancel own `PLACED`/`ACCEPTED`/`READY` orders |
| `RIDER` | Update own location (`POST /api/riders/:id/location`), view/accept/reject own dispatch offers, mark assigned orders `PICKED_UP`/`DELIVERED` |
| `ADMIN` | List/view users, view/track/support any order, perform operational status/cancellation overrides |

Public self-registration (`POST /api/auth/register`) permits `CUSTOMER`, `RESTAURANT`, and `RIDER` only; `ADMIN` accounts cannot be self-registered.

---

## 8. Tracking SSE & AI Support

### Realtime Tracking (`GET /api/orders/:id/track`)
- Authenticated strictly via `Authorization: Bearer <token>` (owning `CUSTOMER` or `ADMIN`).
- Subscribes to Redis Pub/Sub `tracking:order:<orderId>` and begins buffering **before** reading the global Redis `INCR tracking:event_seq` watermark and fetching the authoritative snapshot, preventing missed mid-snapshot events.
- Emits `snapshot`, `status`, and `location` frames with monotonic `id:` fields and `: keepalive` comments every `15s`.
- ETA uses a straight-line Haversine distance model adjusted by a `1.3x` urban road factor (not real road-routing navigation). When a rider is unassigned or stale (>60s), `etaSeconds` is `null`.

### AI Support (`POST /api/support/ask`)
- Rate-limited atomically in Redis (`10 requests / 60s` per user via Lua script → `429 RATE_LIMITED`).
- Uses Groq tool-calling bound strictly to the authorized `orderId` (tool schemas expose `{}` parameters — the model cannot query another customer's order).
- Groq outputs only a validated structured intent (`{ intent, closing_note? }`); the backend constructs the final factual answer deterministically from real PostgreSQL/Redis data.
- Falls back cleanly to deterministic templates when `GROQ_API_KEY` is missing, times out, returns non-2xx, or produces invalid/numeric output.

---

## 9. Running Tests & Build Checks

```powershell
npm --prefix backend run typecheck
npm --prefix backend run build
npm --prefix backend run test:unit
npm --prefix backend test -- tests/integration --runInBand
```

Latest verified test results:
- **Typecheck:** `0` errors (strict mode)
- **Build:** `0` errors (`backend/dist/`)
- **Unit tests:** **9 suites, 54 / 54 passed**
- **Integration tests (live PostgreSQL + Redis):** **7 suites, 35 / 35 passed** (clean exit, zero open handles)

---

## 10. Load Simulation (100 Riders / 300 Orders)

```powershell
npm --prefix backend run load:simulate
```

Latest verified results (`riders: 100`, `orders: 300`, `restaurants: 10`, `rider_capacity: 2`, `seed: 42`):

| Metric | Measured Value |
|---|---|
| Total orders created | `300` |
| Orders assigned / delivered | `298` / `298` (`100%` of assigned delivered) |
| Orders unassigned (retries/attempts exhausted) | `2` |
| Orders in-flight at timeout | `0` |
| Offers (`total` / `accepted` / `rejected` / `expired` / `pending`) | `430` / `298` / `69` / `63` / `0` |
| Peak rider utilization (133 samples) | `2 / 2` (`100%`) |
| Peak fleet load | `55 / 200` (`27.5%`) |
| End-of-run max rider utilization | `0` |
| Duplicate active assignments (SQL) | `0` |
| Rider capacity violations (SQL) | `0` |
| Negative counters / Counter mismatches (SQL) | `0` / `0` |
| Invalid order state transitions | `0` |
| API latency (`p50` / `p95` / `p99`) | `68.97 ms` / `139.11 ms` / `194.83 ms` |
| `dispatch-orders` failed jobs | `0` |
| Tracked `offer-expiry` jobs removed / remaining | `430` / `0` |
| Location stream backlog | `0` |

---

## 11. Known Limitations

- **Backward-compatible legacy order total:** `MenuItem` and `OrderItem` are implemented for item-aware orders (`POST /api/orders` with `items`), which compute trusted totals from PostgreSQL using `Prisma.Decimal`. For contest evaluator compatibility, legacy requests supplying only `total` (without `items`) continue to be accepted.
- **Distance-based ETA:** Uses Haversine straight-line distance × `1.3` urban road factor rather than a live road-routing API.
- **Untrimmed Redis Stream:** `rider:location:buffer` intentionally omits automatic `MAXLEN` trimming to prevent silent history loss; prolonged PostgreSQL outages require monitoring the logged stream backlog warnings.
- **Payment webhook event types:** Only `payment.succeeded` is supported; other event types return `400 VALIDATION_ERROR`.
- **Frontend:** Design system foundation is complete (`frontend/`); business feature pages (Customer, Restaurant, Rider, Admin flows) are not yet implemented.
- **Manual OpenAPI spec:** `backend/src/infra/swagger.ts` is maintained centrally alongside route definitions (path coverage guarded by `docs.unit.test.ts`).


---

## Production Deployment (Render + Vercel)

The backend runs on **Render** ([`render.yaml`](render.yaml) + [`backend/Dockerfile`](backend/Dockerfile)), and the React + Vite frontend runs on **Vercel** ([`frontend/vercel.json`](frontend/vercel.json)).

### Render Backend Services (3 free-tier services)

| Service | Type | Root | Start / Notes |
|---|---|---|---|
| `tomato-postgres` | PostgreSQL 16 (`free`) | — | Managed database |
| `tomato-redis` | Key Value (Redis, `free`, `maxmemoryPolicy: noeviction`) | — | Required for BullMQ |
| `tomato-api` | Web Service (Node, `free`) | `backend` | `startCommand: npm run prisma:migrate:deploy && npm run start:combined`, `RUN_WORKER_IN_API=true`, health check `/health` |

> **Single-service free-tier mode:** Setting `RUN_WORKER_IN_API=true` (or running `npm run start:combined`) runs the Express API and the reusable `startWorkerRuntime()` (outbox relay, location history flush, BullMQ dispatch/expiry workers, and expiry sweep) inside one Node.js process so no paid Render Background Worker is required. Local `npm run dev:api` / `npm run dev:worker` and production `npm run start:api` / `npm run start:worker` remain unchanged for multi-process operation.
>
> **Free-tier limitations:** Render's free web service sleeps after ~15 minutes of inactivity (pausing timers/jobs until the next request wakes it), free Redis is ephemeral on restart (~25 MB; active order sets rebuild via `reconcileActiveOrderSets()`), and free PostgreSQL expires after 30 days.

### Vercel Frontend Configuration

| Setting | Value |
|---|---|
| Root Directory | `frontend` |
| Framework Preset | `Vite` |
| Install Command | `npm ci` (or Vercel default `npm install`) |
| Build Command | `npm run build` |
| Output Directory | `dist` |
| SPA Routing | Configured in [`frontend/vercel.json`](frontend/vercel.json) (`/(.*) -> /index.html`) |
| Environment Variable | `VITE_API_BASE_URL=https://YOUR-RENDER-API-URL/api` |

> **Important:** Live production URLs are **PENDING** until GitHub is connected to Render and Vercel. Never run `prisma migrate reset`, `db push`, or `prisma/seed.ts` against production automatically.

### Required Production Environment Variables

| Variable | Platform / Service | Notes |
|---|---|---|
| `NODE_ENV=production` | Render (`tomato-api`, `tomato-worker`) | Enforces startup security guards |
| `PORT` | Render (`tomato-api`) | Provided automatically by Render |
| `DATABASE_URL` | Render (`tomato-api`, `tomato-worker`) | Wired from `tomato-postgres` |
| `REDIS_URL` | Render (`tomato-api`, `tomato-worker`) | Wired from `tomato-redis` |
| `JWT_SECRET` | Render (`tomato-api`, `tomato-worker`) | Cryptographically random, **>= 32 chars** (must match on both) |
| `JWT_EXPIRES_IN` | Render (`tomato-api`, `tomato-worker`) | Default `24h` |
| `PAYMENT_WEBHOOK_SECRET` | Render (`tomato-api`, `tomato-worker`) | Server-side secret only (never in frontend) |
| `CORS_ORIGIN` | Render (`tomato-api`, `tomato-worker`) | Exact deployed Vercel URL (wildcard `*` is **rejected** in production) |
| `FRONTEND_URL` | Render (`tomato-api`, `tomato-worker`) | Same exact deployed Vercel URL (used for password reset links) |
| `ENABLE_EVAL_HOOK=false` | Render (`tomato-api`, `tomato-worker`) | Blocked if `true` in production |
| `ENABLE_DEV_PAYMENT_SIM=false` | Render (`tomato-api`, `tomato-worker`) | Blocked if `true` in production |
| `ENABLE_DEV_PASSWORD_RESET_PREVIEW=false` | Render (`tomato-api`, `tomato-worker`) | Blocked if `true` in production |
| `PASSWORD_RESET_TOKEN_TTL_MINUTES` | Render (`tomato-api`) | Default `30` (5–120) |
| `GROQ_API_KEY` | Render (`tomato-api`, `tomato-worker`) | Optional; deterministic fallback active when unset |
| `GROQ_MODEL` | Render (`tomato-api`, `tomato-worker`) | Default `llama-3.3-70b-versatile` |
| `VITE_API_BASE_URL` | Vercel (`frontend`) | `https://YOUR-RENDER-API-URL/api` |

### Payment & Email Disclaimers

- **Mock/Contest Payments Only:** This application implements the contest-required HMAC-SHA256 payment webhook (`POST /api/payments/webhook`) with raw-body verification, timestamp freshness, exact amount validation, and duplicate replay protection. **Real-money payment gateways (Stripe/Razorpay/etc.) are not integrated.** Development payment simulation (`POST /api/payments/dev/pay`) is disabled in production.
- **SMTP Email Delivery (PENDING):** `POST /api/auth/forgot-password` generates a CSPRNG token, stores only its SHA-256 hash in `password_reset_tokens`, enforces expiry and single-use consumption, and blocks dev preview links in production. Real email delivery requires installing/wiring an email client and configuring SMTP credentials (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`), which are **not yet wired in `backend/src/config/env.ts`**.
- **Approximate Distance:** Nearby Hyderabad restaurant discovery uses straight-line Haversine distance (`~X.X km away`), not road or driving distance.
