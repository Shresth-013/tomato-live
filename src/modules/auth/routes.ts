import { eq } from "drizzle-orm";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { db } from "../../db/client.js";
import { restaurants, riders, users } from "../../db/schema.js";
import { AppError } from "../../errors.js";
import { hashPassword, verifyPassword } from "./password.js";
import { loginBody, registerBody, tokenResponse } from "./schemas.js";

export const authRoutes: FastifyPluginAsyncZod = async (app) => {
  app.post(
    "/api/auth/register",
    { schema: { body: registerBody, response: { 201: tokenResponse } } },
    async (req, reply) => {
      const body = req.body;
      const passwordHash = await hashPassword(body.password);

      const user = await db.transaction(async (tx) => {
        const [created] = await tx
          .insert(users)
          .values({ role: body.role, email: body.email.toLowerCase(), passwordHash })
          .onConflictDoNothing()
          .returning({ id: users.id });
        if (!created) throw new AppError(409, "EMAIL_TAKEN", "Email is already registered");

        if (body.role === "restaurant") {
          await tx.insert(restaurants).values({ userId: created.id, lat: body.lat, lng: body.lng });
        }
        if (body.role === "rider") {
          await tx.insert(riders).values({ userId: created.id, capacity: body.capacity });
        }
        return { id: created.id, role: body.role };
      });

      const token = app.jwt.sign({ sub: user.id, role: user.role });
      return reply.code(201).send({ token, user });
    },
  );

  app.post(
    "/api/auth/login",
    {
      config: {
        rateLimit: {
          max: 10,
          timeWindow: "1 minute",
          hook: "preHandler",
          keyGenerator: (req) => (req.body as { email: string }).email.toLowerCase(),
        },
      },
      schema: { body: loginBody, response: { 200: tokenResponse } },
    },
    async (req) => {
      const [found] = await db.select().from(users).where(eq(users.email, req.body.email.toLowerCase()));

      if (!found?.passwordHash || !(await verifyPassword(req.body.password, found.passwordHash))) {
        throw new AppError(401, "INVALID_CREDENTIALS", "Wrong email or password");
      }

      const user = { id: found.id, role: found.role };
      return { token: app.jwt.sign({ sub: user.id, role: user.role }), user };
    },
  );
};