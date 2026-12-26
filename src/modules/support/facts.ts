import { and, count, eq } from "drizzle-orm";
import { db } from "../../db/client.js";
import { offers, orders, restaurants } from "../../db/schema.js";
import { redis } from "../../redis.js";
import { GEO_KEY } from "../riders/location.js";
import { etaSeconds } from "../tracking/eta.js";
import { classifyDelay } from "./delay.js";

export async function orderFacts(order: typeof orders.$inferSelect) {
  const [place] = await db.select().from(restaurants).where(eq(restaurants.userId, order.restaurantId));
  const [expired] = await db
    .select({ n: count() })
    .from(offers)
    .where(and(eq(offers.orderId, order.id), eq(offers.status, "EXPIRED")));
  const [pos] = order.riderId ? await redis.geopos(GEO_KEY, order.riderId) : [];
  const rider = pos ? { lat: Number(pos[1]), lng: Number(pos[0]) } : null;
  const drop = order.dropLat != null && order.dropLng != null ? { lat: order.dropLat, lng: order.dropLng } : null;
  const minutes = Math.round((Date.now() - order.createdAt.getTime()) / 60_000);

  return {
    status: {
      order_id: order.id,
      status: order.status,
      rider_assigned: Boolean(order.riderId),
      rider_location: rider,
      eta_seconds: etaSeconds(order.status, order.createdAt, place!, drop, rider),
      minutes_since_order: minutes,
    },
    delay: classifyDelay({
      status: order.status,
      paid: Boolean(order.paidAt),
      hasRider: Boolean(order.riderId),
      expiredOffers: expired!.n,
      minutes,
    }),
  };
}