import { z } from "zod";

const item = z.object({
  name: z.string().min(1).max(100).default("item"),
  qty: z.int().min(1).max(50).default(1),
  price: z.int().min(0).max(100_000).default(0),
});

const point = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

export const createOrderHeaders = z.looseObject({
  "idempotency-key": z.string().min(1).max(200),
});

export const createOrderBody = z.object({
  restaurant_id: z.uuid(),
  items: z.array(item).min(1).max(50),
  drop: point.optional(),
});

export const orderParams = z.object({ id: z.uuid() });

export const orderResponse = z.object({
  id: z.string(),
  status: z.string(),
  total: z.number(),
  customer_id: z.string(),
  restaurant_id: z.string(),
  rider_id: z.string().nullable(),
  items: z.array(item),
  created_at: z.string(),
});

export const statusBody = z.object({
  status: z.enum(["ACCEPTED", "READY", "PICKED_UP", "DELIVERED", "CANCELLED"]),
});
