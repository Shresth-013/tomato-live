import { sql } from "drizzle-orm";
import { check, doublePrecision, integer, pgEnum, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const userRole = pgEnum("user_role", ["customer", "restaurant", "rider", "admin"]);

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  role: userRole("role").notNull(),
  email: text("email").unique(),
  passwordHash: text("password_hash"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const restaurants = pgTable("restaurants", {
  userId: uuid("user_id").primaryKey().references(() => users.id),
  lat: doublePrecision("lat").notNull(),
  lng: doublePrecision("lng").notNull(),
});

export const riders = pgTable(
  "riders",
  {
    userId: uuid("user_id").primaryKey().references(() => users.id),
    capacity: integer("capacity").notNull(),
    activeOrders: integer("active_orders").notNull().default(0),
  },
  (t) => [check("riders_load_check", sql`${t.activeOrders} >= 0 AND ${t.activeOrders} <= ${t.capacity}`)],
);