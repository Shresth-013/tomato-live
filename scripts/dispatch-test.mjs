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
  const data = await res.json();
  return { status: res.status, data };
}

// random spot so riders from earlier runs don't interfere
const near = { lat: 10 + Math.random() * 10, lng: 70 + Math.random() * 10 };
const { data: actors } = await call("POST", "/api/eval/actors", {
  body: { riders: 2, restaurants: 1, customers: 1, near },
});
const [a, b] = actors.riders;
const restaurant = actors.restaurants[0];
const customer = actors.customers[0];

const ping = (r, lat) => call("POST", `/api/riders/${r.id}/location`, { token: r.token, body: { lat, lng: near.lng } });
await ping(a, near.lat);
await ping(b, near.lat + 0.015);

const { data: order } = await call("POST", "/api/orders", {
  token: customer.token,
  headers: { "idempotency-key": randomUUID() },
  body: { restaurant_id: restaurant.id, items: [{ name: "dosa", qty: 1, price: 80 }] },
});

const event = JSON.stringify({
  id: `evt_${randomUUID()}`,
  type: "payment.succeeded",
  data: { order_id: order.id, amount: order.total },
});
const t = Math.floor(Date.now() / 1000);
const v1 = createHmac("sha256", secret).update(`${t}.${event}`).digest("hex");
await call("POST", "/api/payments/webhook", { body: event, headers: { "x-signature": `t=${t},v1=${v1}` } });
await call("POST", `/api/orders/${order.id}/status`, { token: restaurant.token, body: { status: "READY" } });

async function waitForOffer(rider, seconds) {
  for (let i = 0; i < seconds * 2; i++) {
    const { data } = await call("GET", `/api/riders/${rider.id}/offers`, { token: rider.token });
    const offer = data.offers.find((o) => o.order_id === order.id);
    if (offer) return offer;
    await sleep(500);
  }
  assert.fail("no offer arrived");
}

const accept = (r, offer) => call("POST", `/api/riders/${r.id}/offers/${offer.offer_id}/accept`, { token: r.token });

const offerA = await waitForOffer(a, 5);
console.log("PASS nearest rider got the offer");

console.log("waiting for the 30 s timeout...");
const offerB = await waitForOffer(b, 45);
console.log("PASS offer moved to the next rider");

assert.equal((await accept(a, offerA)).status, 409);
console.log("PASS late accept rejected");

assert.equal((await accept(b, offerB)).status, 200);
assert.equal((await accept(b, offerB)).status, 200);
console.log("PASS accept works and is safe to retry");

const { data: final } = await call("GET", `/api/orders/${order.id}`, { token: customer.token });
assert.equal(final.rider_id, b.id);
console.log("PASS order assigned to exactly one rider");