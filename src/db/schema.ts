import { sql } from "drizzle-orm";
import { check, doublePrecision, index, integer, jsonb, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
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

export const orderStatus = pgEnum("order_status", [
  "PLACED", "ACCEPTED", "READY", "PICKED_UP", "DELIVERED", "CANCELLED",
]);

export const orders = pgTable(
  "orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    customerId: uuid("customer_id").notNull().references(() => users.id),
    restaurantId: uuid("restaurant_id").notNull().references(() => restaurants.userId),
    riderId: uuid("rider_id").references(() => riders.userId),
    status: orderStatus("status").notNull().default("PLACED"),
    items: jsonb("items").$type<{ name: string; qty: number; price: number }[]>().notNull(),
    total: integer("total").notNull(),
    dropLat: doublePrecision("drop_lat"),
    dropLng: doublePrecision("drop_lng"),
    idempotencyKey: text("idempotency_key").notNull(),
    requestHash: text("request_hash").notNull(),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("orders_customer_idem_idx").on(t.customerId, t.idempotencyKey),
    index("orders_status_idx").on(t.status),
    check("orders_total_check", sql`${t.total} >= 0`),
  ],
);

export const paymentEvents = pgTable("payment_events", {
  id: text("id").primaryKey(),
  orderId: uuid("order_id").notNull().references(() => orders.id),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
});

export const offerStatus = pgEnum("offer_status", ["PENDING", "ACCEPTED", "EXPIRED"]);

export const offers = pgTable(
  "offers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id").notNull().references(() => orders.id),
    riderId: uuid("rider_id").notNull().references(() => riders.userId),
    status: offerStatus("status").notNull().default("PENDING"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("offers_one_pending_per_order").on(t.orderId).where(sql`${t.status} = 'PENDING'`),
    index("offers_order_idx").on(t.orderId),
    index("offers_rider_idx").on(t.riderId, t.status),
  ],
);