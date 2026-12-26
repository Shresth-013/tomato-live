import { db } from "../../db/client.js";
import { users } from "../../db/schema.js";
import { hashPassword } from "./password.js";

export async function seedAdmin() {
  const email = process.env.ADMIN_EMAIL?.toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  if (!email || !password) return;

  await db
    .insert(users)
    .values({ role: "admin", email, passwordHash: await hashPassword(password) })
    .onConflictDoNothing();
}