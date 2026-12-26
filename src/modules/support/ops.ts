import { desc, notInArray } from "drizzle-orm";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { db } from "../../db/client.js";
import { orders } from "../../db/schema.js";
import { requireRole } from "../auth/guard.js";
import { orderFacts } from "./facts.js";

export const opsRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    "/api/ops/delays",
    { onRequest: requireRole("admin"), schema: { security: [{ bearerAuth: [] }] } },
    async () => {
      const active = await db
        .select()
        .from(orders)
        .where(notInArray(orders.status, ["DELIVERED", "CANCELLED"]))
        .orderBy(desc(orders.createdAt))
        .limit(50);

      const rows = await Promise.all(
        active.map(async (o) => ({ order_id: o.id, status: o.status, ...(await orderFacts(o)).delay })),
      );
      const summary: Record<string, number> = {};
      for (const r of rows) summary[r.reason_code] = (summary[r.reason_code] ?? 0) + 1;

      return { summary, orders: rows };
    },
  );
};