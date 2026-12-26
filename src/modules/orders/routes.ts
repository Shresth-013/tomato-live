import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { db } from "../../db/client.js";
import { orders, restaurants, riders } from "../../db/schema.js";
import { AppError } from "../../errors.js";
import { requireRole } from "../auth/guard.js";
import { createOrderBody, createOrderHeaders, orderParams, orderResponse, statusBody } from "./schemas.js";
import { transitions } from "./state-machine.js";
import { enqueueDispatch } from "../dispatch/queue.js";
import { publishOrder } from "../tracking/bus.js";

export function toOrderJson(o: typeof orders.$inferSelect) {
  return {
    id: o.id,
    status: o.status,
    total: o.total,
    customer_id: o.customerId,
    restaurant_id: o.restaurantId,
    rider_id: o.riderId,
    items: o.items,
    created_at: o.createdAt.toISOString(),
  };
}

const security = [{ bearerAuth: [] }];

export const orderRoutes: FastifyPluginAsyncZod = async (app) => {
  app.post(
    "/api/orders",
    {
      onRequest: requireRole("customer"),
      schema: { security, headers: createOrderHeaders, body: createOrderBody, response: { 201: orderResponse } },
    },
    async (req, reply) => {
      const { restaurant_id, items, drop } = req.body;
      const customerId = req.user.sub;
      const key = req.headers["idempotency-key"];
      const requestHash = createHash("sha256").update(JSON.stringify(req.body)).digest("hex");

      const [restaurant] = await db.select().from(restaurants).where(eq(restaurants.userId, restaurant_id));
      if (!restaurant) throw new AppError(404, "RESTAURANT_NOT_FOUND", "Restaurant not found");

      const [created] = await db
        .insert(orders)
        .values({
          customerId,
          restaurantId: restaurant_id,
          items,
          total: items.reduce((sum, i) => sum + i.qty * i.price, 0),
          dropLat: drop?.lat,
          dropLng: drop?.lng,
          idempotencyKey: key,
          requestHash,
        })
        .onConflictDoNothing({ target: [orders.customerId, orders.idempotencyKey] })
        .returning();

      if (created) return reply.code(201).send(toOrderJson(created));

      const [existing] = await db
        .select()
        .from(orders)
        .where(and(eq(orders.customerId, customerId), eq(orders.idempotencyKey, key)));

      if (!existing || existing.requestHash !== requestHash) {
        throw new AppError(422, "IDEMPOTENCY_KEY_REUSED", "This key was used with a different request");
      }
      return reply.code(201).send(toOrderJson(existing));
    },
  );

  app.get(
    "/api/orders/:id",
    { onRequest: requireRole(), schema: { security, params: orderParams, response: { 200: orderResponse } } },
    async (req) => {
      const [order] = await db.select().from(orders).where(eq(orders.id, req.params.id));
      const { sub, role } = req.user;
      const allowed =
        order && (role === "admin" || [order.customerId, order.restaurantId, order.riderId].includes(sub));

      if (!order || !allowed) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
      return toOrderJson(order);
    },
  );
    app.post(
    "/api/orders/:id/status",
    {
      onRequest: requireRole(),
      schema: { security, params: orderParams, body: statusBody, response: { 200: orderResponse } },
    },
    async (req) => {
      const { sub, role } = req.user;
      const to = req.body.status;

    const result = await db.transaction(async (tx) => {
        const [order] = await tx.select().from(orders).where(eq(orders.id, req.params.id)).for("update");
        const owner = { customer: order?.customerId, restaurant: order?.restaurantId, rider: order?.riderId };

        if (!order || (role !== "admin" && owner[role] !== sub)) {
          throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
        }
        const from = transitions[to][role];
        if (!from) throw new AppError(403, "FORBIDDEN", `Your role cannot set ${to}`);

        // payment may already have accepted the order
        if (to === "ACCEPTED" && order.status === "ACCEPTED") return toOrderJson(order);

        if (!from.includes(order.status)) {
          throw new AppError(409, "ILLEGAL_TRANSITION", `Cannot move from ${order.status} to ${to}`);
        }
        if (to === "ACCEPTED" && !order.paidAt) {
          throw new AppError(409, "PAYMENT_REQUIRED", "Order is not paid yet");
        }
        if (to === "PICKED_UP" && !order.riderId) {
          throw new AppError(409, "NO_RIDER", "No rider is assigned");
        }

        const [updated] = await tx
          .update(orders)
          .set({ status: to, updatedAt: new Date() })
          .where(eq(orders.id, order.id))
          .returning();

        if (order.riderId && (to === "DELIVERED" || to === "CANCELLED")) {
          await tx
            .update(riders)
            .set({ activeOrders: sql`${riders.activeOrders} - 1` })
            .where(eq(riders.userId, order.riderId));
        }
        return toOrderJson(updated!);
      });
        if (to === "READY") await enqueueDispatch(result.id);
        await publishOrder(result.id);
      return result;
    },
  );
};

