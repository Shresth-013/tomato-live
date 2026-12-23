# Tomato Live: Project Context

Solo entry for India AI Open, Round 2 (Software Engineer, Backend, Build level). This document records the requirements, constraints, plan and design decisions for the project. AI assistance is logged in the [README](../README.md#ai-usage-log).

## 1. Problem statement

**Order dispatch and live tracking backend.** Tomato handles 50,000 orders a day in one city. When food is ready, the nearest free rider must be assigned within seconds. No order may go to two riders, no rider may exceed capacity, and customers must see the rider move live with an ETA. The API is what gets tested; a frontend is optional.

**Expected architecture:** Order API, async dispatch worker driven by a queue (never inside the HTTP request), rider location ingestion (pings every 5 s), and a realtime gateway (SSE or WebSocket). One deployable with clear modules is acceptable.

## 2. API contract (kept exactly)

- `POST /api/orders` (with `Idempotency-Key` header)
- `POST /api/orders/:id/status`
- `POST /api/riders/:id/location`
- `POST /api/riders/:id/offers/:offerId/accept`
- `GET /api/orders/:id`
- `GET /api/orders/:id/track` (SSE), or a WebSocket channel documented in the README
- OpenAPI docs at `/docs`

### Automated test hooks (kept exactly)

- `POST /api/eval/actors`, enabled by an environment flag
  - Body: `{"riders": n, "restaurants": n, "customers": n, "near": {"lat", "lng"}, "rider_capacity": 2}`
  - Returns: `{"riders":[{"id","token","capacity"}], "restaurants":[{"id","token"}], "customers":[{"id","token"}]}`
- `GET /api/riders/:id/offers` returns `{"offers":[{"offer_id","order_id"}]}`
- `POST /api/payments/webhook`
  - Body: `{"id", "type":"payment.succeeded", "data":{"order_id","amount"}}`
  - Header: `X-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>`
  - Secret: supplied through the `WEBHOOK_SECRET` environment variable
- Order JSON includes `id`, `status`, `total`.

## 3. Requirements

Mandatory items count only if they work on the live deployment.

| ID | Requirement |
|----|-------------|
| M1 | Auth and roles (customer, restaurant, rider, admin) with JWT, input validation, one consistent error format |
| M2 | Order state machine with legal transitions only: PLACED → ACCEPTED → READY → PICKED_UP → DELIVERED, plus cancellation rules. Idempotent order creation |
| M3 | Efficient storage of high-frequency rider pings (Redis GEO, PostGIS or similar). Riders silent for 60 s go offline |
| M4 | On READY, offer to the nearest available rider in a radius. Accept within 30 s or move to the next rider. Safe under parallel dispatch: never two riders per order, never over capacity |
| M5 | Customers subscribe to their order for live rider location, status and updating ETA |
| M6 | Signed webhook from a mock payment provider: verify signature, process idempotently, accept the order only after payment succeeds |
| M7 | `POST /api/support/ask` answers "where is my order?" and "why is it late?" from real order data through tool calls, never inventing a status. Delay reasons are classified for ops |

**Good to have:** G1 integration tests for dispatch races. G2 simulator creating 200 orders and 100 moving riders.

**Bonus (+30, total capped at 100):** batching two orders on one route, surge-aware assignment, rate limiting.

### Scoring

| Area | Points |
|------|--------|
| API design and auth | 10 |
| State machine and idempotency | 15 |
| Location store | 10 |
| Dispatch under concurrency (100 riders, 300 orders in 2 minutes, zero double assignment) | 20 |
| Realtime tracking and ETA | 15 |
| Payment webhook (forged and replayed requests rejected) | 10 |
| AI support | 10 |
| Engineering (tests, deployment, docs) | 10 |

The final score is 50% project and 50% a 20-minute AI-led code walkthrough (one attempt). Known topics: preventing double assignment, accepts arriving after timeout, and how location writes scale.

## 4. Submission rules

- Deadline: Sunday 27 December 2026, 11:59 PM IST. Links lock on submit.
- Public GitHub repository created after 21 December. Commit history is reviewed and commits should be spread across the days.
- The live link must work unattended, in incognito, and stay up until 31 January 2027.
- No secrets in the repository or its history.
- `README.md`: setup, `.env.example`, test logins, feature status, AI usage log.
- `ARCHITECTURE.md`: diagram, data model, trade-offs.
- AI tools are allowed. Every line must be understood, and their use logged honestly.

## 5. Plan

| Day | Focus |
|-----|-------|
| 23 Dec | Repository, TypeScript scaffold, `/health`, project docs |
| 24 Dec | Schema, auth and roles, validation, error format, `/docs`, eval actors, state machine, idempotent orders, payment webhook, first deploy |
| 25 Dec | Location ingestion, offline detection, queue, dispatch, offers, timeouts, race tests, redeploy |
| 26 Dec | SSE tracking and ETA, AI support and delay classification, simulator, load test on the live link |
| 27 Dec | Bonus items only if all mandatory items pass live, docs, checklist, walkthrough practice. Submit by 8 PM IST |

Priorities: deploy early, and protect mandatory items and high-point areas first.

## 6. Stack and design

- **Runtime:** Node.js 24 LTS, TypeScript (strict), Fastify, Zod, `@fastify/swagger`
- **Data:** Drizzle or Prisma (to be decided), Docker Compose for local Postgres and Redis
- **Testing:** Vitest
- **Hosting:** Render free web service, Neon free Postgres, Render free Key Value. Neon is chosen because Render's free Postgres expires before the required uptime date. Free-tier limits must be verified before relying on them, and the brief's listed tiers take precedence.

### Planned design

- **Sleep and worker limits:** an external uptime ping on `/health`. The BullMQ worker runs in the web process as a separate module.
- **Redis durability:** `noeviction` policy for BullMQ. State is recoverable from Postgres if Redis restarts.
- **Locations:** `GEOADD`/`GEOSEARCH` with a last-seen sorted set and an offline sweeper. Pings are not written to Postgres.
- **Double assignment:** Postgres is the source of truth. Transactions with conditional updates (`rider_id IS NULL`, `active_orders < capacity`) and a partial unique index allowing one pending offer per order. Pending offers count when picking candidates.
- **Timeouts:** one delayed job per offer. Accept succeeds only while the offer is pending and unexpired, otherwise `409`. A sweeper re-queues stuck READY orders.
- **Idempotency:** unique `(customer_id, idempotency_key)` plus a request hash.
- **Webhook:** raw body, timing-safe comparison, timestamp tolerance, unique event ID, amount and order checks.
- **Tracking:** SSE with auth and ownership check, heartbeats and Redis pub/sub. ETA from distance, average speed and order stage.
- **AI support:** free-tier LLM with real tool calls, ownership checks, status always read from the database, rule-based delay reason codes and a deterministic fallback.
- **Rate limiting:** must not break the evaluator's simulator.
- **Frontend (optional):** a small live-map page, only after all mandatory items work.

## 7. Current state of the codebase

- ES modules with `NodeNext`; relative imports end in `.js`.
- The app is built in `src/app.ts` and started in `src/server.ts`, so tests can use it without opening a port.
- ORM and data model are not yet decided.
- Folders: `src/`, `docs/`. Planned modules: auth, orders, riders, dispatch, tracking, payments, support, eval.
- Local machine still needs the upgrade from Node 23.7.0 to 24 LTS.

## 8. Working conventions

- One logical change per commit, using Conventional Commits. No empty or filler commits.
- Commit timestamps stay real. History is never backdated or rewritten.
- Changes are run and verified, and understood, before moving on.
- Each phase ends with tests and a walkthrough review.
- Unclear requirements (request bodies, status payloads, AI tool names, free tiers) are checked against the official brief, not guessed.
- [`PROGRESS.md`](PROGRESS.md) is updated after each group of steps. This file is updated when a decision changes.

## 9. Quality bar

Modular structure, structured logs, health check, centralized errors, database indexes and migrations, race-condition tests with real parallel requests, GitHub Actions CI, a simulator, and an `ARCHITECTURE.md` explaining how the system would scale to 50,000 orders a day. Only what is built and measured is claimed.