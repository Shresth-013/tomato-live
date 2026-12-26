import { eq } from "drizzle-orm";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { db } from "../../db/client.js";
import { orders, restaurants } from "../../db/schema.js";
import { AppError } from "../../errors.js";
import { redis } from "../../redis.js";
import { requireRole } from "../auth/guard.js";
import { orderParams } from "../orders/schemas.js";
import { GEO_KEY } from "../riders/location.js";
import { subscribe } from "./bus.js";
import { etaSeconds, type Point } from "./eta.js";

async function load(orderId: string) {
  const [row] = await db
    .select({ order: orders, restaurant: restaurants })
    .from(orders)
    .innerJoin(restaurants, eq(restaurants.userId, orders.restaurantId))
    .where(eq(orders.id, orderId));
  return row;
}

async function riderPosition(riderId: string): Promise<Point | null> {
  const [pos] = await redis.geopos(GEO_KEY, riderId);
  return pos ? { lat: Number(pos[1]), lng: Number(pos[0]) } : null;
}

export const trackingRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    "/api/orders/:id/track",
    { onRequest: requireRole(), schema: { security: [{ bearerAuth: [] }], params: orderParams } },
    async (req, reply) => {
      const orderId = req.params.id;
      const { sub, role } = req.user;
      let row = await load(orderId);
      const allowed =
        row && (role === "admin" || [row.order.customerId, row.order.restaurantId, row.order.riderId].includes(sub));
      if (!allowed) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");

      reply.hijack();
      const res = reply.raw;
      res.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
        connection: "keep-alive",
        "x-accel-buffering": "no",
      });

      const stops: (() => void)[] = [];
      let closed = false;
      let watching: string | null = null;

      const send = (type: string, location: Point | null) => {
        if (closed || !row) return;
        const { order, restaurant } = row;
        const drop = order.dropLat != null && order.dropLng != null ? { lat: order.dropLat, lng: order.dropLng } : null;
        res.write(`data: ${JSON.stringify({
          type,
          order_id: order.id,
          status: order.status,
          rider_id: order.riderId,
          rider_location: location,
          eta_seconds: etaSeconds(order.status, order.createdAt, restaurant, drop, location),
        })}\n\n`);
      };

      const keep = (stop: () => void) => (closed ? stop() : stops.push(stop));

      // run updates one at a time so events stay in order
      let chain = Promise.resolve();
      const queue = (task: () => Promise<void>) => {
        chain = chain.then(task).catch((err) => req.log.error(err));
      };

      const refresh = (type: string) => async () => {
        row = await load(orderId);
        const riderId = row?.order.riderId ?? null;
        if (riderId && riderId !== watching) {
          watching = riderId;
          keep(await subscribe(`rider:${riderId}`, (msg) => queue(async () => send("location", JSON.parse(msg)))));
        }
        send(type, riderId ? await riderPosition(riderId) : null);
        if (row && ["DELIVERED", "CANCELLED"].includes(row.order.status)) res.end();
      };

      const heartbeat = setInterval(() => res.write(": ping\n\n"), 15_000);
      res.on("close", () => {
        closed = true;
        clearInterval(heartbeat);
        stops.forEach((stop) => stop());
      });

      // subscribe before the first snapshot so no change is missed
      keep(await subscribe(`order:${orderId}`, () => queue(refresh("status"))));
      queue(refresh("snapshot"));
    },
  );
};