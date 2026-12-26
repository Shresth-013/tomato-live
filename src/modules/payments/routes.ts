import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { db } from "../../db/client.js";
import { orders, paymentEvents } from "../../db/schema.js";
import { AppError } from "../../errors.js";
import { isValidSignature } from "./signature.js";
import { publishOrder } from "../tracking/bus.js";

const eventSchema = z.object({
  id: z.string().min(1).max(200),
  type: z.literal("payment.succeeded"),
  data: z.object({ order_id: z.uuid(), amount: z.number() }),
});

function parseEvent(raw: Buffer) {
  try {
    return eventSchema.parse(JSON.parse(raw.toString("utf8")));
  } catch {
    throw new AppError(400, "VALIDATION_ERROR", "Invalid webhook body");
  }
}

export async function paymentRoutes(app: FastifyInstance) {
  const secret = process.env.WEBHOOK_SECRET;
  if (!secret) throw new Error("WEBHOOK_SECRET is not set");

  // keep the exact bytes: the signature is computed over them
  app.removeAllContentTypeParsers();
  app.addContentTypeParser("application/json", { parseAs: "buffer" }, (_req, body, done) => done(null, body));

  app.post("/api/payments/webhook", async (req) => {
    const raw = req.body as Buffer;
    const header = req.headers["x-signature"];
    if (typeof header !== "string" || !Buffer.isBuffer(raw) || !isValidSignature(header, raw, secret!)) {
      throw new AppError(401, "INVALID_SIGNATURE", "Signature verification failed");
    }
    const event = parseEvent(raw);

    await db.transaction(async (tx) => {
      const [order] = await tx.select().from(orders).where(eq(orders.id, event.data.order_id)).for("update");
      if (!order) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
      if (order.total !== event.data.amount) {
        throw new AppError(422, "AMOUNT_MISMATCH", "Amount does not match the order total");
      }

      const inserted = await tx
        .insert(paymentEvents)
        .values({ id: event.id, orderId: order.id })
        .onConflictDoNothing()
        .returning();
      if (!inserted.length) throw new AppError(409, "DUPLICATE_EVENT", "Event already processed");

      await tx
        .update(orders)
        .set({
          paidAt: order.paidAt ?? new Date(),
          status: order.status === "PLACED" ? "ACCEPTED" : order.status,
          updatedAt: new Date(),
        })
        .where(eq(orders.id, order.id));
    });
    await publishOrder(event.data.order_id);
    return { received: true };
  });
}