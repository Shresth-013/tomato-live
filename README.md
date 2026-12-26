# Tomato Live

Order dispatch and live rider tracking backend, built for India AI Open, Round 2 (Software Engineer, Backend).

**Live:** https://tomato-live-rqpd.onrender.com · **API docs:** [/docs](https://tomato-live-rqpd.onrender.com/docs)

> Hosted on a free tier, so the first request after an idle period can take about a minute.

## Stack

Node.js 24, TypeScript, Fastify, Zod, Drizzle ORM, PostgreSQL (Neon), Redis, BullMQ, Render.

## Feature status

| ID | Feature | Status |
|----|---------|--------|
| M1 | Auth, roles, validation, error format | Partial: admin login pending |
| M2 | Order state machine, idempotent creation | Working on live |
| M3 | Rider locations (Redis GEO), offline after 60 s | Pings working on live; offline removal verified locally |
| M4 | Dispatch with 30 s offers | Working on live; load test pending |
| M5 | Live tracking and ETA | Not started |
| M6 | Signed, idempotent payment webhook | Working on live |
| M7 | AI support and delay classification | Not started |

## Setup

Requires Node.js 24 and Docker.

```bash
git clone https://github.com/Shresth-013/tomato-live.git
cd tomato-live
npm install
cp .env.example .env    # then set JWT_SECRET and WEBHOOK_SECRET
docker compose up -d
npm run db:migrate
npm run dev
```

## Testing

With the server running:

```bash
node --env-file=.env scripts/smoke.mjs          # orders and payments
node --env-file=.env scripts/dispatch-test.mjs  # offers, timeout, late accept
```

Set `BASE_URL` to run them against a deployment.

## Test logins

Create customers, restaurants and riders with tokens (enabled by `EVAL_ENABLED=true`):

```http
POST /api/eval/actors
{"riders":2,"restaurants":1,"customers":1,"near":{"lat":12.97,"lng":77.59},"rider_capacity":2}
```

## Request bodies

| Endpoint | Body |
|----------|------|
| `POST /api/orders` (header `Idempotency-Key`) | `{"restaurant_id","items":[{"name","qty","price"}],"drop":{"lat","lng"}}` (`drop` optional) |
| `POST /api/orders/:id/status` | `{"status":"ACCEPTED \| READY \| PICKED_UP \| DELIVERED \| CANCELLED"}` |
| `POST /api/riders/:id/location` | `{"lat","lng"}` |
| `POST /api/riders/:id/offers/:offerId/accept` | none |

