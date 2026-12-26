# Tomato Live

Order dispatch and live rider tracking backend, built for India AI Open, Round 2 (Software Engineer, Backend).

**Live:** https://tomato-live-rqpd.onrender.com · **API docs:** [/docs](https://tomato-live-rqpd.onrender.com/docs) · **Design:** [ARCHITECTURE.md](ARCHITECTURE.md)

> Hosted on a free tier, so the first request after an idle period can take about a minute.

## Highlights

- Load test on the live link: 100 riders, 300 orders, all delivered, zero double assignments, p95 assignment 3 s.
- Double assignment is prevented by row locks, a partial unique index and a capacity constraint.
- Race condition tests run against real Postgres and Redis in CI.

## Stack

Node.js 24, TypeScript, Fastify, Zod, Drizzle ORM, PostgreSQL (Neon), Redis, BullMQ, Gemini API, Render.

## Feature status

| ID | Feature | Status |
|----|---------|--------|
| M1 | Auth, roles, validation, one error format | Working |
| M2 | Order state machine, idempotent creation | Working |
| M3 | Rider locations (Redis GEO), offline after 60 s | Working |
| M4 | Dispatch with 30 s offers | Working |
| M5 | Live tracking and ETA over SSE | Working |
| M6 | Signed, idempotent payment webhook | Working |
| M7 | AI support and delay classification | Working |
| G1 | Integration tests for dispatch races | Done |
| G2 | Simulator: 300 orders, 100 riders | Done |
| Bonus | Rate limiting | Login and AI support only |
| Bonus | Batching: same restaurant, drops within 2 km | Working, covered by a test |
| Bonus | Surge-aware radius: 5 km, or 8 km when more than 10 orders wait | Working, rule covered by a unit test |

## Test logins

Password for all demo accounts: `TomatoDemo#2027`

| Role | Email |
|------|-------|
| Admin | `admin@tomato.test` |
| Customer | `customer@tomato.test` |
| Restaurant | `restaurant@tomato.test` |
| Rider | `rider@tomato.test` |

Log in with `POST /api/auth/login` and send the token as `Authorization: Bearer <token>`.

For bulk test actors:

```http
POST /api/eval/actors
{"riders":2,"restaurants":1,"customers":1,"near":{"lat":12.97,"lng":77.59},"rider_capacity":2}
```

## API

| Endpoint | Role | Body |
|----------|------|------|
| `POST /api/auth/register` | public | `{"role","email","password"}`, plus `lat`, `lng` for restaurants and `capacity` for riders |
| `POST /api/auth/login` | public | `{"email","password"}` |
| `POST /api/orders` (header `Idempotency-Key`) | customer | `{"restaurant_id","items":[{"name","qty","price"}],"drop":{"lat","lng"}}`, `drop` optional; item `name`, `qty` and `price` default to `item`, `1` and `0` |
| `GET /api/orders/:id` | order participant, admin | |
| `POST /api/orders/:id/status` | by role | `{"status":"ACCEPTED \| READY \| PICKED_UP \| DELIVERED \| CANCELLED"}` |
| `GET /api/orders/:id/track` | order participant, admin | SSE stream |
| `POST /api/riders/:id/location` | rider | `{"lat","lng"}` |
| `GET /api/riders/:id/offers` | rider | |
| `POST /api/riders/:id/offers/:offerId/accept` | rider | |
| `POST /api/payments/webhook` | signed | `{"id","type":"payment.succeeded","data":{"order_id","amount"}}` |
| `POST /api/support/ask` | customer, admin | `{"question","order_id"}`, `order_id` optional |
| `GET /api/ops/delays` | admin | |

Errors always have the shape `{"error":{"code","message","details"}}`, where `details` is optional.

### Tracking events

Each SSE message is JSON with `type` (`snapshot`, `status` or `location`), `order_id`, `status`, `rider_id`, `rider_location` and `eta_seconds`.

### AI support tools

`get_order_status` and `get_delay_reason`. Neither takes arguments: the server selects the order after checking ownership. A rule-based answer is used if the model fails (`"source":"fallback"`).

## Setup

Requires Node.js 24 and Docker.

```bash
git clone https://github.com/Shresth-013/tomato-live.git
cd tomato-live
npm install
cp .env.example .env    # then fill in the values
docker compose up -d
npm run db:migrate
npm run dev
```

## Testing

Stop the dev server before `npm test`, so its worker does not take the test orders.

```bash
npm test                                        # dispatch race tests
node --env-file=.env scripts/smoke.mjs          # orders and payments
node --env-file=.env scripts/dispatch-test.mjs  # offers, timeout, late accept
node --env-file=.env scripts/tracking-test.mjs  # SSE tracking
node --env-file=.env scripts/simulate.mjs       # load test
```

The scripts need a running server. Set `BASE_URL` to target a deployment.

## AI Usage & Development Transparency

AI tools were used throughout the development lifecycle as pair-programming and engineering assistance tools. They accelerated implementation, documentation, testing workflows, and problem-solving. Technical direction, requirement interpretation, execution, validation, and deployment were handled through active developer oversight.

### AI Usage Log

| Date | Tool | Area / Tasks Assisted | Developer Contribution |
|---|---|---|---|
| 23 Dec 2026 | Claude | Project planning, requirement breakdown, TypeScript project scaffolding, initial setup, `.gitignore`, health-check endpoint, and documentation structure. | Defined the initial development direction, evaluated the proposed project structure, executed setup steps, and verified the initial implementation. |
| 24 Dec 2026 | Claude | Database schema design, authentication flows, order management, payment integration, and webhook implementation. | Reviewed implementation against requirements, integrated modules, and validated application behavior. |
| 25 Dec 2026 | Claude | Rider location management, dispatch logic, smoke tests, and deployment assistance. | Ran local tests, verified API workflows, checked integration between modules, and handled deployment. |
| 26 Dec 2026 | Claude | Dispatch and tracking improvements, AI support integration, simulator, automated test scripts, race-condition testing, CI configuration, rate limiting, and project documentation (`README.md`, `ARCHITECTURE.md`). | Executed and evaluated generated implementations, tested critical workflows, validated live deployment, and reviewed project documentation. |
| 27 Dec 2026 | Claude | Order batching implementation, surge-radius logic, related test cases, item-level defaults, and documentation updates. | Reviewed batching and surge-radius behavior, validated the implementation through tests, checked item defaults, and updated project documentation. |
| Runtime | Gemini API | AI-powered responses through `/api/support/ask`. | Integrated the API into the application and used server-side tools to ground responses in application context. |

