import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";

const base = process.env.BASE_URL ?? "http://localhost:3000";
const secret = process.env.WEBHOOK_SECRET;
assert(secret, "WEBHOOK_SECRET is not set");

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

function check(name, res, status) {
  assert.equal(res.status, status, `${name}: ${res.status} ${JSON.stringify(res.data)}`);
  console.log(`PASS ${name}`);
  return res.data;
}

const actors = check("create actors", await call("POST", "/api/eval/actors", {
  body: { riders: 1, restaurants: 1, customers: 1, near: { lat: 12.97, lng: 77.59 } },
}), 200);
const customer = actors.customers[0];
const restaurant = actors.restaurants[0];

const request = {
  token: customer.token,
  headers: { "idempotency-key": randomUUID() },
  body: { restaurant_id: restaurant.id, items: [{ name: "dosa", qty: 2, price: 80 }] },
};
const order = check("create order", await call("POST", "/api/orders", request), 201);
const again = check("retry order", await call("POST", "/api/orders", request), 201);
assert.equal(again.id, order.id, "retry created a second order");

const event = JSON.stringify({
  id: `evt_${randomUUID()}`,
  type: "payment.succeeded",
  data: { order_id: order.id, amount: order.total },
});
const t = Math.floor(Date.now() / 1000);
const v1 = createHmac("sha256", secret).update(`${t}.${event}`).digest("hex");
const pay = (sig) => call("POST", "/api/payments/webhook", {
  body: event,
  headers: { "x-signature": `t=${t},v1=${sig}` },
});

check("forged webhook rejected", await pay("0".repeat(64)), 401);
check("valid webhook", await pay(v1), 200);
check("replayed webhook rejected", await pay(v1), 409);

const status = (s) => call("POST", `/api/orders/${order.id}/status`, {
  token: restaurant.token,
  body: { status: s },
});
check("mark READY", await status("READY"), 200);
check("illegal transition rejected", await status("ACCEPTED"), 409);

const final = check("read order", await call("GET", `/api/orders/${order.id}`, { token: customer.token }), 200);
assert.equal(final.status, "READY");

check("cancel test order", await status("CANCELLED"), 200);

console.log("All checks passed against", base);