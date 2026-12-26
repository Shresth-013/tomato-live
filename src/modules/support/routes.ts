import { and, desc, eq } from "drizzle-orm";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { db } from "../../db/client.js";
import { orders } from "../../db/schema.js";
import { AppError } from "../../errors.js";
import { requireRole } from "../auth/guard.js";
import { orderFacts } from "./facts.js";
import { askGemini } from "./llm.js";

// reject answers that claim progress the database does not show
function contradicts(answer: string, status: string) {
  if (status !== "DELIVERED" && /(has been|was|is) delivered/i.test(answer))
    return true;
  return (
    !["PICKED_UP", "DELIVERED"].includes(status) &&
    /picked up your|out for delivery|on (its|the) way/i.test(answer)
  );
}

export const supportRoutes: FastifyPluginAsyncZod = async (app) => {
  app.post(
    "/api/support/ask",
    {
      config: {
        rateLimit: {
          max: 10,
          timeWindow: "1 minute",
          hook: "preHandler",
          keyGenerator: (req) => req.user.sub,
        },
      },
      onRequest: requireRole("customer", "admin"),
      schema: {
        security: [{ bearerAuth: [] }],
        body: z.object({
          question: z.string().min(1).max(500),
          order_id: z.uuid().optional(),
        }),
      },
    },
    async (req) => {
      const { question, order_id } = req.body;
      const { sub, role } = req.user;
      const [order] = await db
        .select()
        .from(orders)
        .where(
          and(
            role === "admin" ? undefined : eq(orders.customerId, sub),
            order_id ? eq(orders.id, order_id) : undefined,
          ),
        )
        .orderBy(desc(orders.createdAt))
        .limit(1);
      if (!order) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");

      const facts = await orderFacts(order);
      const eta = facts.status.eta_seconds;
      let source = "llm";
      let answer: string;

      try {
        answer = await askGemini(question, {
          get_order_status: {
            description:
              "Current status, rider and ETA in minutes of the customer's order",
            run: () => {
              const { eta_seconds, ...rest } = facts.status;
              return {
                ...rest,
                eta_minutes:
                  eta_seconds == null ? null : Math.ceil(eta_seconds / 60),
              };
            },
          },
          get_delay_reason: {
            description: "Whether the order is late and why",
            run: () => facts.delay,
          },
        });
        if (contradicts(answer, order.status))
          throw new Error("Answer contradicts order status");
      } catch (err) {
        req.log.warn({ err }, "support fallback");
        source = "fallback";
        answer =
          `Your order status is ${order.status}. ${facts.delay.explanation}` +
          (eta == null
            ? ""
            : ` Estimated arrival in about ${Math.ceil(eta / 60)} minutes.`);
      }

      return {
        order_id: order.id,
        status: order.status,
        delay_reason: facts.delay.reason_code,
        eta_seconds: eta,
        answer,
        source,
      };
    },
  );
};
