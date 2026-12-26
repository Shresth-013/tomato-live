import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

const base = process.env.BASE_URL ?? "http://localhost:3000";
const secret = process.env.WEBHOOK_SECRET;

async function call(method, path, { token, body, headers = {} } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: {
      ...(body && { "content-type": "application/json" }),
      ...(token && { authorization: `Bearer ${token}` }),
      ...headers,
    },
    body: typeof body === "string" ? body : body && JSON.stringify(body),
  });
  return { status: res.status, data: await res.json() };
}

async function waitFor(what, fn, seconds = 15) {
  for (let i = 0; i < seconds * 5; i++) {
    const value = await fn();
    if (value) return value;
    await sleep(200);
  }
  assert.fail(`timed out waiting for ${what}`);
}

const near = { lat: 10 + Math.random() * 10, lng: 70 + Math.random() * 10 };
const { data: actors } = await call("POST", "/api/eval/actors", {
  body: { riders: 1, restaurants: 1, customers: 2, near },
});
const rider = actors.riders[0];
const restaurant = actors.restaurants[0];
const [customer, stranger] = actors.customers;

const { data: order } = await call("POST", "/api/orders", {
  token: customer.token,
  headers: { "idempotency-key": randomUUID() },
  body: {
    restaurant_id: restaurant.id,
    items: [{ name: "dosa", qty: 1, price: 80 }],
    drop: { lat: near.lat + 0.02, lng: near.lng },
  },
});

const trackUrl = `${base}/api/orders/${order.id}/track`;
const denied = await fetch(trackUrl, { headers: { authorization: `Bearer ${stranger.token}` } });
assert.equal(denied.status, 404);
console.log("PASS another customer cannot track the order");

const stream = await fetch(trackUrl, {
  headers: { authorization: `Bearer ${customer.token}` },
  signal: AbortSignal.timeout(90_000),
});
assert.equal(stream.status, 200);

const events = [];
const finished = (async () => {
  let buffer = "";
  for await (const chunk of stream.body.pipeThrough(new TextDecoderStream())) {
    buffer += chunk;
    const parts = buffer.split("\n\n");
    buffer = parts.pop();
    for (const part of parts) {
      if (part.startsWith("data: ")) events.push(JSON.parse(part.slice(6)));
    }
  }
})();

const seen = (what, test) => waitFor(what, () => events.find(test));
await seen("snapshot", (e) => e.type === "snapshot");
console.log("PASS snapshot received");

const ping = (lat) => call("POST", `/api/riders/${rider.id}/location`, { token: rider.token, body: { lat, lng: near.lng } });
const setStatus = (actor, status) => call("POST", `/api/orders/${order.id}/status`, { token: actor.token, body: { status } });

await ping(near.lat + 0.005);

const event = JSON.stringify({
  id: `evt_${randomUUID()}`,
  type: "payment.succeeded",
  data: { order_id: order.id, amount: order.total },
});
const t = Math.floor(Date.now() / 1000);
const v1 = createHmac("sha256", secret).update(`${t}.${event}`).digest("hex");
await call("POST", "/api/payments/webhook", { body: event, headers: { "x-signature": `t=${t},v1=${v1}` } });
await seen("ACCEPTED", (e) => e.status === "ACCEPTED");
await setStatus(restaurant, "READY");

const offer = await waitFor("offer", async () => {
  const { data } = await call("GET", `/api/riders/${rider.id}/offers`, { token: rider.token });
  return data.offers.find((o) => o.order_id === order.id);
});
await call("POST", `/api/riders/${rider.id}/offers/${offer.offer_id}/accept`, { token: rider.token });
await seen("rider assigned", (e) => e.rider_id === rider.id);
console.log("PASS status updates arrive live");

await sleep(500);
await ping(near.lat + 0.001);
const moved = await seen("location", (e) => e.type === "location");
assert(moved.eta_seconds > 0);
console.log(`PASS rider location arrives with ETA ${moved.eta_seconds}s`);

await setStatus(rider, "PICKED_UP");
await setStatus(rider, "DELIVERED");
await seen("DELIVERED", (e) => e.status === "DELIVERED");
await finished;
console.log("PASS stream closes after delivery");