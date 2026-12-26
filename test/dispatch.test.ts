import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, expect, test } from "vitest";
import { db, pool } from "../src/db/client.js";
import { offers, orders, restaurants, riders, users } from "../src/db/schema.js";
import { acceptOffer, dispatchOrder } from "../src/modules/dispatch/engine.js";
import { GEO_KEY, saveLocation } from "../src/modules/riders/location.js";
import { redis } from "../src/redis.js";

const spot = { lat: 40 + Math.random() * 10, lng: Math.random() * 50 };
const restaurantId = randomUUID();
const customerId = randomUUID();
const riderIds = Array.from({ length: 8 }, () => randomUUID());
const orderIds = Array.from({ length: 20 }, () => randomUUID());

async function addRider(id: string) {
  await db.insert(users).values({ id, role: "rider" });
  await db.insert(riders).values({ userId: id, capacity: 2 });
  await saveLocation(id, spot.lat, spot.lng);
}

const pendingOffers = () =>
  db.select().from(offers).where(and(inArray(offers.orderId, orderIds), eq(offers.status, "PENDING")));

beforeAll(async () => {
  await db.insert(users).values([{ id: restaurantId, role: "restaurant" }, { id: customerId, role: "customer" }]);
  await db.insert(restaurants).values({ userId: restaurantId, ...spot });
  for (const id of riderIds) await addRider(id);
  await db.insert(orders).values(orderIds.map((id) => ({
    id, customerId, restaurantId, status: "READY" as const, paidAt: new Date(),
    items: [{ name: "meal", qty: 1, price: 100 }], total: 100,
    idempotencyKey: id, requestHash: "test",
  })));
});

afterAll(async () => {
  await db.update(orders).set({ status: "CANCELLED" }).where(eq(orders.restaurantId, restaurantId));
  await redis.zrem(GEO_KEY, ...riderIds);
  await redis.quit();
  await pool.end();
});

test("parallel dispatch never double-offers or exceeds capacity", async () => {
  await Promise.all(orderIds.flatMap((id) => [dispatchOrder(id), dispatchOrder(id), dispatchOrder(id)]));
  for (const id of orderIds) await dispatchOrder(id); // fill slots skipped while riders were locked

  const open = await pendingOffers();
  expect(open).toHaveLength(16); // 8 riders x capacity 2
  expect(new Set(open.map((o) => o.orderId)).size).toBe(16);
  for (const id of riderIds) expect(open.filter((o) => o.riderId === id)).toHaveLength(2);
});

test("parallel accepts assign each order once", async () => {
  const open = await pendingOffers();
  await Promise.all(open.flatMap((o) => [acceptOffer(o.id, o.riderId), acceptOffer(o.id, o.riderId)]));

  const load = await db.select().from(riders).where(inArray(riders.userId, riderIds));
  expect(load.map((r) => r.activeOrders)).toEqual(Array(8).fill(2));
  const rows = await db.select().from(orders).where(inArray(orders.id, orderIds));
  expect(rows.filter((o) => o.riderId)).toHaveLength(16);
});

test("an expired offer cannot be accepted", async () => {
  const lateRider = randomUUID();
  riderIds.push(lateRider);
  await addRider(lateRider);

  const [waiting] = (await db.select().from(orders).where(inArray(orders.id, orderIds))).filter((o) => !o.riderId);
  await dispatchOrder(waiting!.id);
  const [offer] = await db.select().from(offers).where(eq(offers.riderId, lateRider));
  await db.update(offers).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(offers.id, offer!.id));

  await expect(acceptOffer(offer!.id, lateRider)).rejects.toMatchObject({ code: "OFFER_EXPIRED" });
});