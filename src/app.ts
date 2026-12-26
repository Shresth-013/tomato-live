import fastifySwagger from "@fastify/swagger";
import fastifySwaggerUi from "@fastify/swagger-ui";
import Fastify from "fastify";
import { jsonSchemaTransform, serializerCompiler, validatorCompiler } from "fastify-type-provider-zod";
import { registerAuth, requireRole } from "./modules/auth/guard.js";
import { authRoutes } from "./modules/auth/routes.js";
import { evalRoutes } from "./modules/eval/routes.js";
import { orderRoutes } from "./modules/orders/routes.js";
import { paymentRoutes } from "./modules/payments/routes.js";
import { riderRoutes } from "./modules/riders/routes.js";
import { dispatchRoutes } from "./modules/dispatch/routes.js";
import { trackingRoutes } from "./modules/tracking/routes.js";
import { supportRoutes } from "./modules/support/routes.js";
import { opsRoutes } from "./modules/support/ops.js";
import rateLimit from "@fastify/rate-limit";
import { AppError, registerErrorHandling } from "./errors.js";

export function buildApp() {
  const app = Fastify({ logger: true });

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  registerErrorHandling(app);
  registerAuth(app);

  app.register(fastifySwagger, {
    openapi: {
      info: { title: "Tomato Live API", version: "1.0.0" },
      components: { securitySchemes: { bearerAuth: { type: "http", scheme: "bearer" } } },
    },
    transform: jsonSchemaTransform,
  });
  app.register(fastifySwaggerUi, { routePrefix: "/docs" });
  app.register(rateLimit, {
  global: false,
  errorResponseBuilder: (_req, ctx) =>
    new AppError(429, "RATE_LIMITED", `Too many requests, retry in ${ctx.after}`),
});
  app.register(authRoutes);
  app.register(orderRoutes);
  app.register(paymentRoutes);
  app.register(riderRoutes);
  app.register(dispatchRoutes);
  app.register(trackingRoutes);
  app.register(supportRoutes);
  app.register(opsRoutes);
  if (process.env.EVAL_ENABLED === "true") app.register(evalRoutes);

  app.get("/", { schema: { hide: true } }, (_req, reply) => reply.redirect("/docs"));
  app.get("/health", async () => ({ status: "ok", uptime: process.uptime() }));
  app.get("/api/me", { onRequest: requireRole() }, async (req) => ({ id: req.user.sub, role: req.user.role }));

  return app;
}