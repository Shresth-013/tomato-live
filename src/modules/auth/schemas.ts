import { z } from "zod";

const credentials = {
  email: z.email().max(254),
  password: z.string().min(8).max(100),
};

export const registerBody = z.discriminatedUnion("role", [
  z.object({ role: z.literal("customer"), ...credentials }),
  z.object({
    role: z.literal("restaurant"),
    ...credentials,
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
  }),
  z.object({ role: z.literal("rider"), ...credentials, capacity: z.int().min(1).max(5).default(2) }),
]);

export const loginBody = z.object(credentials);

export const tokenResponse = z.object({
  token: z.string(),
  user: z.object({ id: z.string(), role: z.enum(["customer", "restaurant", "rider", "admin"]) }),
});