# Architecture

Tomato Live is a single deployable Node.js service with clear modules. PostgreSQL is the source of truth, and Redis holds live, rebuildable data.

## Overview

```mermaid
flowchart LR
  C[Customer] -->|orders, support| API
  Re[Restaurant] -->|status| API
  R[Rider] -->|pings, accept| API
  P[Mock payment provider] -->|signed webhook| API

  subgraph Service[Fastify service]
    API[HTTP API]
    W[Dispatch worker]
    S[SSE tracking]
  end

  API --> PG[(PostgreSQL)]
  API -->|GEOADD, publish| RD[(Redis)]
  API -->|enqueue| RD
  RD -->|jobs| W
  W --> PG
  W -->|GEOSEARCH| RD
  RD -->|pub/sub| S
  S --> C
  API -->|tool calls| LLM[Gemini API]
```

| Module | Responsibility |
|--------|----------------|
| `auth` | Registration, login, JWT, role guard, admin seed |
| `orders` | Idempotent creation and the status state machine |
| `payments` | Webhook signature check and idempotent processing |
| `riders` | Location ingestion and offline sweeper |
| `dispatch` | Queue, worker, offers and accept |
| `tracking` | SSE stream, pub/sub and ETA |
| `support` | Order questions through tool calls, delay reasons for ops |
| `eval` | Test actors, enabled only by `EVAL_ENABLED=true` |

## Data model

```mermaid
erDiagram
  USERS ||--o| RESTAURANTS : "is"
  USERS ||--o| RIDERS : "is"
  USERS ||--o{ ORDERS : "places"
  RESTAURANTS ||--o{ ORDERS : "receives"
  RIDERS |o--o{ ORDERS : "carries"
  ORDERS ||--o{ OFFERS : "has"
  RIDERS ||--o{ OFFERS : "gets"
  ORDERS ||--o{ PAYMENT_EVENTS : "paid by"
```

Key constraints, enforced by the database:

- `orders (customer_id, idempotency_key)` is unique.
- `offers (order_id)` is unique where `status = 'PENDING'`.
- `riders`: `0 <= active_orders <= capacity`.
- `payment_events.id` is the primary key, so an event is processed once.

## Order lifecycle

`PLACED → ACCEPTED → READY → PICKED_UP → DELIVERED`

- A verified payment moves `PLACED` to `ACCEPTED`. An unpaid order cannot be accepted.
- A customer can cancel until `ACCEPTED`. A restaurant or admin can cancel until `READY`.
- Each status change locks the order row, so concurrent changes run one at a time.
- Delivery or cancellation frees the rider's capacity in the same transaction.

## Dispatch

1. Marking an order `READY` adds a job to a BullMQ queue. Dispatch never runs inside the HTTP request.
2. The worker locks the order, then searches Redis GEO for riders within 5 km of the restaurant, nearest first.
3. It skips riders offered this order in the last 90 s, riders locked by another dispatch, and riders with no spare capacity. Pending offers count towards capacity.
4. It creates a 30 s offer and schedules a delayed job. When that job runs, the offer is expired and the next rider is tried.
5. A sweeper re-queues `READY` orders that have no rider, which covers "no rider nearby" and lost Redis jobs.

**Batching:** a nearby rider already holding a not-yet-picked-up order from the same restaurant, with a drop within 2 km, is considered first. It changes only the order of candidates, so all locks and capacity checks still apply. It is not full route optimisation.

**Surge:** when more than 10 `READY` orders have no rider, the search radius widens from 5 km to 8 km. This finds more candidates at the cost of longer pickups. The load test keeps riders close together, so it does not measure the effect of the wider radius.

### Preventing double assignment

| Guard | Protects against |
|-------|------------------|
| `FOR UPDATE` on the order row | Two workers or riders acting on one order at once |
| Partial unique index on pending offers | Two open offers for one order |
| `FOR NO KEY UPDATE SKIP LOCKED` on the rider row | Two dispatches filling the same rider slot |
| Conditional update `active_orders < capacity` and check constraint | Over-capacity riders |

**Late accept:** accept succeeds only if the offer is still `PENDING` and unexpired, checked under lock. Otherwise it returns `409`. Repeating a successful accept returns the same success.

Both dispatch and accept lock the order first, which keeps lock ordering consistent.

## Rider locations

Each ping runs one Redis transaction: `GEOADD` for position, `ZADD` for last-seen time and `PUBLISH` for live tracking. Nothing is written to PostgreSQL. Every 5 s a Lua script atomically removes riders silent for 60 s.

## Live tracking and ETA

`GET /api/orders/:id/track` is a Server-Sent Events stream, limited to the order's customer, restaurant, assigned rider or an admin. It sends a snapshot, then status and location events, with a heartbeat every 15 s. A reconnect receives a fresh snapshot.

ETA uses straight-line distance at 20 km/h and 15 minutes of preparation. Without a drop point it assumes a 3 km delivery leg.

## Payments and idempotency

- The webhook signature is an HMAC-SHA256 over the raw body, compared in constant time, with a 300 s timestamp tolerance.
- The order amount must match. A replayed event returns `409`.
- Order creation inserts first and lets the unique index decide. A reused key with a different body returns `422`.

## AI support

The server selects the order after an ownership check. The model calls `get_order_status` and `get_delay_reason`, which take no arguments, so it cannot request another order. The `status` field always comes from PostgreSQL. If the model fails or claims progress the data does not show, a rule-based answer is returned. Delay reasons are rule-based codes, summarised for admins at `GET /api/ops/delays`.

## Measured performance

`scripts/simulate.mjs` against the live free-tier deployment:

| Metric | Result |
|--------|--------|
| Riders / orders | 100 / 300 over 2 minutes |
| Delivered | 300 |
| Double assignments / over capacity | 0 / 0 |
| Time from READY to accepted, p50 / p95 | 1.5–1.6 s / 2.4–2.7 s |
| Server errors or timeouts | 0 |

Times include the simulated rider polling for offers every 2 s. These are two short runs, not a sustained load test.

## Trade-offs

| Choice | Why | Cost |
|--------|-----|------|
| One process for API and worker | Free tier has no background worker | They compete for the same CPU |
| Redis GEO, not PostGIS | Cheap high-frequency writes | Positions are lost on restart until the next ping |
| SSE, not WebSocket | Updates only flow to the client | No client-to-server channel |
| Postgres row locks | Correctness in one place | Contention grows with load |
| Offers to one rider at a time | Simple and fair to the nearest rider | Slow if several riders ignore offers |

## Scaling to 50,000 orders a day

50,000 orders a day averages about 0.6 orders per second. Assuming a 10x peak (about 6 per second), this exceeds the 2.5 per second tested so far.

Assuming 5,000 online riders pinging every 5 s, location writes are about 1,000 per second. The next steps would be:

- Run API, worker and SSE gateway as separate services, each scaled on its own.
- Partition GEO keys by zone, then move to Redis Cluster.
- Add PostgreSQL connection pooling and read replicas, and archive old orders and offers.
- Publish events through an outbox so none are lost between commit and publish.

## Known limitations

- A pending offer on a cancelled order still counts against that rider until it expires (up to 30 s).
- ETA ignores roads and traffic.
- Status events are published after the transaction commits, so a crash in between drops one event until the next change or reconnect.
- The free web service sleeps when idle, and the free Redis is not persistent.
- Rate limits cover only login (per email) and support (per user), and are held in memory per instance.
- A rider who goes offline after accepting keeps the order, which is not reassigned automatically.