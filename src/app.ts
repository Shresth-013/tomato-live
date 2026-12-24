import Fastify from "fastify";
import { registerErrorHandling } from "./errors.js";

export function buildApp() {
  const app = Fastify({ logger: true });
  registerErrorHandling(app);

  app.get("/health", async () => ({
    status: "ok",
    uptime: process.uptime(),
  }));

  return app;
}