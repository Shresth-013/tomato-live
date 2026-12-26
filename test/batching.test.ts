import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, expect, test } from "vitest";
import { db, pool } from "../src/db/client.js";
import { offers, orders, restaurants, riders, users } from "../src/db/schema.js";
import { dispatchOrder } from "../src/modules/dispatch/engine.js";
import { GEO_KEY, saveLocation } from "../src/modules/riders/location.js";
import { redis } from "../src/redis.js";

const spot = { lat: -40 + Math.random() * 10, lng: Math.random() * 50 };
const [restaurantId, customerId, nearRider, batchRider] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];

async function addOrder(dropLat: number, riderId?: string) {
  const id = randomUUID();
  await db.insert(orders).values({
    id, customerId, restaurantId, riderId, status: "READY", paidAt: new Date(),
    items: [{ name: "meal", qty: 1, price: 100 }], total: 100,
    dropLat, dropLng: spot.lng, idempotencyKey: id, requestHash: "test",
  });
  return id;
}

const offeredTo = async (orderId: string) =>
  (await db.select().from(offers).where(eq(offers.orderId, orderId)))[0]?.riderId;

afterAll(async () => {
  await db.update(orders).set({ status: "CANCELLED" }).where(eq(orders.restaurantId, restaurantId));
  await redis.zrem(GEO_KEY, nearRider, batchRider);
  await redis.quit();
  await pool.end();
});

test("batches nearby drops and otherwise picks the nearest rider", async () => {
  await db.insert(users).values([
    { id: restaurantId, role: "restaurant" }, { id: customerId, role: "customer" },
    { id: nearRider, role: "rider" }, { id: batchRider, role: "rider" },
  ]);
  await db.insert(restaurants).values({ userId: restaurantId, ...spot });
  await db.insert(riders).values([
    { userId: nearRider, capacity: 2 },
    { userId: batchRider, capacity: 2, activeOrders: 1 },
  ]);
  await saveLocation(nearRider, spot.lat, spot.lng);
  await saveLocation(batchRider, spot.lat + 0.02, spot.lng);
  await addOrder(spot.lat + 0.03, batchRider);

  const away = await addOrder(spot.lat + 0.2);
  await dispatchOrder(away);
  expect(await offeredTo(away)).toBe(nearRider);

  const close = await addOrder(spot.lat + 0.032);
  await dispatchOrder(close);
  expect(await offeredTo(close)).toBe(batchRider);
});