import { z } from "zod";

const count = z.int().min(0).max(1000);
const actor = z.object({ id: z.string(), token: z.string() });

export const actorsBody = z.object({
  riders: count,
  restaurants: count,
  customers: count,
  near: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }),
  rider_capacity: z.int().min(1).max(10).default(2),
});

export const actorsResponse = z.object({
  riders: z.array(actor.extend({ capacity: z.number() })),
  restaurants: z.array(actor),
  customers: z.array(actor),
});