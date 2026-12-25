import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { AppError } from "../../errors.js";
import { requireRole } from "../auth/guard.js";
import { saveLocation } from "./location.js";

export const riderRoutes: FastifyPluginAsyncZod = async (app) => {
  app.post(
    "/api/riders/:id/location",
    {
      onRequest: requireRole("rider"),
      schema: {
        security: [{ bearerAuth: [] }],
        params: z.object({ id: z.uuid() }),
        body: z.object({ lat: z.number().min(-85).max(85), lng: z.number().min(-180).max(180) }),
      },
    },
    async (req) => {
      if (req.params.id !== req.user.sub) throw new AppError(403, "FORBIDDEN", "Not your rider account");
      await saveLocation(req.user.sub, req.body.lat, req.body.lng);
      return { ok: true };
    },
  );
};