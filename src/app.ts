import Fastify from "fastify";
import { registerErrorHandling } from "./errors.js";
import { registerAuth, requireRole } from "./modules/auth/guard.js";

export function buildApp() {
  const app = Fastify({ logger: true });
  registerErrorHandling(app);
  registerAuth(app);

app.get("/api/me", { onRequest: requireRole() }, async (req) => ({
  id: req.user.sub,
  role: req.user.role,
}));

  app.get("/health", async () => ({
    status: "ok",
    uptime: process.uptime(),
  }));

  return app;
}