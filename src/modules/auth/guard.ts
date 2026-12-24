import fastifyJwt from "@fastify/jwt";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { AppError } from "../../errors.js";

export type Role = "customer" | "restaurant" | "rider" | "admin";

declare module "@fastify/jwt" {
  interface FastifyJWT {
    payload: { sub: string; role: Role };
    user: { sub: string; role: Role };
  }
}

export function registerAuth(app: FastifyInstance) {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error("JWT_SECRET is not set");

  app.register(fastifyJwt, { secret, sign: { expiresIn: "7d" } });
}

export function requireRole(...roles: Role[]) {
  return async (req: FastifyRequest) => {
    try {
      await req.jwtVerify();
    } catch {
      throw new AppError(401, "UNAUTHORIZED", "Missing or invalid token");
    }
    if (roles.length > 0 && !roles.includes(req.user.role)) {
      throw new AppError(403, "FORBIDDEN", "Your role cannot do this");
    }
  };
}