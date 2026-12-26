import { createHmac, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

const base = process.env.BASE_URL ?? "http://localhost:3000";
const secret = process.env.WEBHOOK_SECRET;
const RIDERS = Number(process.env.RIDERS ?? 100);
const ORDERS = Number(process.env.ORDERS ?? 300);
const WINDOW_MS = Number(process.env.WINDOW_S ?? 120) * 1000;

const failures = {};
async function call(method, path, { token, body, headers = {} } = {}) {
  try {
    const res = await fetch(base + path, {
      method,
      headers: {
        ...(body && { "content-type": "application/json" }),
        ...(token && { authorization: `Bearer ${token}` }),
        ...headers,
      },
      body: typeof body === "string" ? body : body && JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    const data = await res.json();
    if (res.status >= 500) failures[res.status] = (failures[res.status] ?? 0) + 1;
    return { status: res.status, data };
  } catch (err) {
    failures[err.name] = (failures[err.name] ?? 0) + 1;
    return { status: 0, data: null };
  }
}

const near = { lat: 10 + Math.random() * 10, lng: 70 + Math.random() * 10 };
const spot = () => ({ lat: near.lat + (Math.random() - 0.5) * 0.02, lng: near.lng + (Math.random() - 0.5) * 0.02 });
const { data: actors } = await call("POST", "/api/eval/actors", {
  body: { riders: RIDERS, restaurants: 20, customers: 50, near, rider_capacity: 2 },
});

const orders = new Map(); // id -> { restaurant, readyAt, riders:Set, done }
const load = new Map(actors.riders.map((r) => [r.id, 0]));
let overCapacity = 0;
let running = true;

async function deliver(rider, id) {
  const set = (status) => call("POST", `/api/orders/${id}/status`, { token: rider.token, body: { status } });
  await sleep(3000 + Math.random() * 5000);
  await set("PICKED_UP");
  await sleep(3000 + Math.random() * 5000);
  load.set(rider.id, load.get(rider.id) - 1);
  if ((await set("DELIVERED")).status === 200) orders.get(id).done = true;
}

async function riderLoop(rider) {
  await sleep(Math.random() * 2000);
  let lastPing = 0;
  while (running) {
    if (Date.now() - lastPing >= 5000) {
      lastPing = Date.now();
      await call("POST", `/api/riders/${rider.id}/location`, { token: rider.token, body: spot() });
    }
    const { data } = await call("GET", `/api/riders/${rider.id}/offers`, { token: rider.token });
    for (const offer of data?.offers ?? []) {
      const res = await call("POST", `/api/riders/${rider.id}/offers/${offer.offer_id}/accept`, { token: rider.token });
      const order = orders.get(offer.order_id);
      if (res.status !== 200 || !order || order.riders.has(rider.id)) continue;
      order.riders.add(rider.id);
      order.assignedAt = Date.now();
      load.set(rider.id, load.get(rider.id) + 1);
      if (load.get(rider.id) > 2) overCapacity++;
      deliver(rider, offer.order_id);
    }
    await sleep(2000);
  }
}

async function placeOrder(i) {
  const customer = actors.customers[i % actors.customers.length];
  const restaurant = actors.restaurants[i % actors.restaurants.length];
  const created = await call("POST", "/api/orders", {
    token: customer.token,
    headers: { "idempotency-key": randomUUID() },
    body: { restaurant_id: restaurant.id, items: [{ name: "meal", qty: 1, price: 100 }], drop: spot() },
  });
  if (created.status !== 201) return;
  const { id, total } = created.data;
  orders.set(id, { restaurant, riders: new Set(), done: false });

  const event = JSON.stringify({ id: `evt_${randomUUID()}`, type: "payment.succeeded", data: { order_id: id, amount: total } });
  const t = Math.floor(Date.now() / 1000);
  const v1 = createHmac("sha256", secret).update(`${t}.${event}`).digest("hex");
  await call("POST", "/api/payments/webhook", { body: event, headers: { "x-signature": `t=${t},v1=${v1}` } });

  orders.get(id).readyAt = Date.now();
  await call("POST", `/api/orders/${id}/status`, { token: restaurant.token, body: { status: "READY" } });
}

const riders = actors.riders.map(riderLoop);
await sleep(5000);

const started = Date.now();
const placed = [];
for (let i = 0; i < ORDERS; i++) {
  placed.push(placeOrder(i));
  await sleep(WINDOW_MS / ORDERS);
}
await Promise.all(placed);

const all = [...orders.values()];
while (all.some((o) => !o.done) && Date.now() - started < WINDOW_MS + 180_000) await sleep(2000);
running = false;
await Promise.all(riders);

for (const [id, o] of orders) {
  if (!o.done) await call("POST", `/api/orders/${id}/status`, { token: o.restaurant.token, body: { status: "CANCELLED" } });
}

const waits = all.filter((o) => o.assignedAt).map((o) => o.assignedAt - o.readyAt).sort((a, b) => a - b);
const pct = (p) => (waits.length ? (waits[Math.floor((waits.length - 1) * p)] / 1000).toFixed(1) : "-");
console.log({
  created: orders.size,
  assigned: waits.length,
  delivered: all.filter((o) => o.done).length,
  double_assigned: all.filter((o) => o.riders.size > 1).length,
  over_capacity: overCapacity,
  assign_p50_s: pct(0.5),
  assign_p95_s: pct(0.95),
  failures,
});
process.exit(0);