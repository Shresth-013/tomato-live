import { randomUUID } from "node:crypto";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { db } from "../../db/client.js";
import { restaurants, riders, users } from "../../db/schema.js";
import type { Role } from "../auth/guard.js";
import { actorsBody, actorsResponse } from "./schemas.js";

const newIds = (n: number) => Array.from({ length: n }, () => randomUUID());
const jitter = () => (Math.random() - 0.5) * 0.01; // about ±550 m

export const evalRoutes: FastifyPluginAsyncZod = async (app) => {
  app.post(
    "/api/eval/actors",
    { schema: { body: actorsBody, response: { 200: actorsResponse } } },
    async (req) => {
      const { near, rider_capacity: capacity } = req.body;
      const riderIds = newIds(req.body.riders);
      const restaurantIds = newIds(req.body.restaurants);
      const customerIds = newIds(req.body.customers);

      const rows = [
        ...riderIds.map((id) => ({ id, role: "rider" as const })),
        ...restaurantIds.map((id) => ({ id, role: "restaurant" as const })),
        ...customerIds.map((id) => ({ id, role: "customer" as const })),
      ];

      await db.transaction(async (tx) => {
        if (rows.length) await tx.insert(users).values(rows);
        if (riderIds.length) {
          await tx.insert(riders).values(riderIds.map((userId) => ({ userId, capacity })));
        }
        if (restaurantIds.length) {
          await tx.insert(restaurants).values(
            restaurantIds.map((userId) => ({ userId, lat: near.lat + jitter(), lng: near.lng + jitter() })),
          );
        }
      });

      const actor = (id: string, role: Role) => ({ id, token: app.jwt.sign({ sub: id, role }) });

      return {
        riders: riderIds.map((id) => ({ ...actor(id, "rider"), capacity })),
        restaurants: restaurantIds.map((id) => actor(id, "restaurant")),
        customers: customerIds.map((id) => actor(id, "customer")),
      };
    },
  );
};