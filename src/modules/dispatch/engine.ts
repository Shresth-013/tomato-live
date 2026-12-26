import { and, count, eq, gt, inArray, isNull, lte, sql } from "drizzle-orm";
import { db } from "../../db/client.js";
import { offers, orders, restaurants, riders } from "../../db/schema.js";
import { AppError } from "../../errors.js";
import { redis } from "../../redis.js";
import { GEO_KEY } from "../riders/location.js";
import { preferBatch } from "./batching.js";
import { radiusKm } from "./surge.js";

export const OFFER_MS = 30_000;

const REOFFER_AFTER_MS = 90_000;

// returns true if a new offer was made
export async function dispatchOrder(orderId: string) {
  return db.transaction(async (tx) => {
    const [order] = await tx
      .select()
      .from(orders)
      .where(eq(orders.id, orderId))
      .for("update");
    if (!order || order.status !== "READY" || order.riderId) return false;

    const now = new Date();
    const mine = and(eq(offers.orderId, orderId), eq(offers.status, "PENDING"));
    await tx
      .update(offers)
      .set({ status: "EXPIRED" })
      .where(and(mine, lte(offers.expiresAt, now)));
    const [live] = await tx.select().from(offers).where(mine);
    if (live) return false;

    const [place] = await tx
      .select()
      .from(restaurants)
      .where(eq(restaurants.userId, order.restaurantId));
    const [waiting] = await tx
      .select({ n: count() })
      .from(orders)
      .where(and(eq(orders.status, "READY"), isNull(orders.riderId)));
    const nearby = (await redis.call(
      "GEOSEARCH",
      GEO_KEY,
      "FROMLONLAT",
      place!.lng,
      place!.lat,
      "BYRADIUS",
      radiusKm(waiting!.n),
      "km",
      "ASC",
      "COUNT",
      200,
    )) as string[];

    const recent = await tx
      .select({ riderId: offers.riderId })
      .from(offers)
      .where(
        and(
          eq(offers.orderId, orderId),
          gt(offers.createdAt, new Date(now.getTime() - REOFFER_AFTER_MS)),
        ),
      );
    const skip = new Set(recent.map((r) => r.riderId));

    const partners = await tx
      .select({
        riderId: orders.riderId,
        lat: orders.dropLat,
        lng: orders.dropLng,
      })
      .from(orders)
      .where(
        and(
          eq(orders.restaurantId, order.restaurantId),
          eq(orders.status, "READY"),
          inArray(orders.riderId, nearby),
        ),
      );

    for (const riderId of preferBatch(nearby, partners, {
      lat: order.dropLat,
      lng: order.dropLng,
    })) {
      if (skip.has(riderId)) continue;
      // skip riders another dispatch is looking at, so we never wait or deadlock
      const [rider] = await tx
        .select()
        .from(riders)
        .where(eq(riders.userId, riderId))
        .for("no key update", { skipLocked: true });
      if (!rider) continue;

      const [pending] = await tx
        .select({ n: count() })
        .from(offers)
        .where(
          and(
            eq(offers.riderId, riderId),
            eq(offers.status, "PENDING"),
            gt(offers.expiresAt, now),
          ),
        );
      if (rider.activeOrders + pending!.n >= rider.capacity) continue;

      await tx.insert(offers).values({
        orderId,
        riderId,
        expiresAt: new Date(now.getTime() + OFFER_MS),
      });
      return true;
    }
    return false;
  });
}

export async function acceptOffer(offerId: string, riderId: string) {
  return db.transaction(async (tx) => {
    const [found] = await tx
      .select()
      .from(offers)
      .where(and(eq(offers.id, offerId), eq(offers.riderId, riderId)));
    if (!found) throw new AppError(404, "OFFER_NOT_FOUND", "Offer not found");

    // lock order first, then offer: same order everywhere
    const [order] = await tx
      .select()
      .from(orders)
      .where(eq(orders.id, found.orderId))
      .for("update");
    const [offer] = await tx
      .select()
      .from(offers)
      .where(eq(offers.id, offerId))
      .for("update");
    const result = {
      offer_id: offerId,
      order_id: found.orderId,
      status: "ACCEPTED",
    };

    if (offer!.status === "ACCEPTED") return result;
    if (offer!.status !== "PENDING" || offer!.expiresAt <= new Date()) {
      throw new AppError(409, "OFFER_EXPIRED", "This offer has expired");
    }
    if (order!.status !== "READY" || order!.riderId) {
      throw new AppError(
        409,
        "OFFER_UNAVAILABLE",
        "Order is no longer available",
      );
    }

    const [rider] = await tx
      .update(riders)
      .set({ activeOrders: sql`${riders.activeOrders} + 1` })
      .where(
        and(
          eq(riders.userId, riderId),
          sql`${riders.activeOrders} < ${riders.capacity}`,
        ),
      )
      .returning();
    if (!rider) throw new AppError(409, "AT_CAPACITY", "Rider is at capacity");

    await tx
      .update(orders)
      .set({ riderId, updatedAt: new Date() })
      .where(eq(orders.id, order!.id));
    await tx
      .update(offers)
      .set({ status: "ACCEPTED" })
      .where(eq(offers.id, offerId));
    return result;
  });
}
