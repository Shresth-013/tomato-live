import type { orders } from "../../db/schema.js";
import type { Role } from "../auth/guard.js";

export type Status = (typeof orders.$inferSelect)["status"];

// target status -> role -> statuses it may move from
export const transitions: Record<Status, Partial<Record<Role, Status[]>>> = {
  PLACED: {},
  ACCEPTED: { restaurant: ["PLACED"], admin: ["PLACED"] },
  READY: { restaurant: ["ACCEPTED"], admin: ["ACCEPTED"] },
  PICKED_UP: { rider: ["READY"], admin: ["READY"] },
  DELIVERED: { rider: ["PICKED_UP"], admin: ["PICKED_UP"] },
  CANCELLED: {
    customer: ["PLACED", "ACCEPTED"],
    restaurant: ["PLACED", "ACCEPTED", "READY"],
    admin: ["PLACED", "ACCEPTED", "READY"],
  },
};