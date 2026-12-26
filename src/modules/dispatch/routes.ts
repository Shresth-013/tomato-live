import { and, eq, gt } from "drizzle-orm";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { db } from "../../db/client.js";
import { offers, orders } from "../../db/schema.js";
import { AppError } from "../../errors.js";
import { requireRole } from "../auth/guard.js";
import { acceptOffer } from "./engine.js";
import { publishOrder } from "../tracking/bus.js";

const security = [{ bearerAuth: [] }];

function assertSelf(paramId: string, userId: string) {
  if (paramId !== userId) throw new AppError(403, "FORBIDDEN", "Not your rider account");
}

export const dispatchRoutes: FastifyPluginAsyncZod = async (app) => {
  // accept has no body, so tolerate an empty JSON request
  app.removeContentTypeParser("application/json");
  app.addContentTypeParser("application/json", { parseAs: "string" }, (_req, _body, done) => done(null, undefined));

  app.get(
    "/api/riders/:id/offers",
    { onRequest: requireRole("rider"), schema: { security, params: z.object({ id: z.uuid() }) } },
    async (req) => {
      assertSelf(req.params.id, req.user.sub);
      const rows = await db
        .select({ offer_id: offers.id, order_id: offers.orderId })
        .from(offers)
        .innerJoin(orders, eq(orders.id, offers.orderId))
        .where(and(
          eq(offers.riderId, req.user.sub),
          eq(offers.status, "PENDING"),
          gt(offers.expiresAt, new Date()),
          eq(orders.status, "READY"),
        ));
      return { offers: rows };
    },
  );

  app.post(
    "/api/riders/:id/offers/:offerId/accept",
    { onRequest: requireRole("rider"), schema: { security, params: z.object({ id: z.uuid(), offerId: z.uuid() }) } },
    async (req) => {
      assertSelf(req.params.id, req.user.sub);
      const result = await acceptOffer(req.params.offerId, req.user.sub);
      await publishOrder(result.order_id);
      return result;
    },
  );
};