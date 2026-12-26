import type { Status } from "../orders/state-machine.js";

export const PROMISED_MIN = 35;

const reasons = {
  NONE: "The order is on schedule.",
  COMPLETED: "The order is already closed.",
  PAYMENT_PENDING: "Payment has not been confirmed yet.",
  PREPARATION_DELAY: "The restaurant is still preparing the food.",
  NO_RIDER_AVAILABLE: "The food is ready but no rider is available nearby yet.",
  OFFERS_UNANSWERED: "Riders were offered this order but have not accepted.",
  AWAITING_PICKUP: "A rider is assigned and has not picked up the food yet.",
  IN_TRANSIT_DELAY: "The rider is on the way and the trip is taking longer than expected.",
};

export function classifyDelay(o: {
  status: Status; paid: boolean; hasRider: boolean; expiredOffers: number; minutes: number;
}) {
  const closed = o.status === "DELIVERED" || o.status === "CANCELLED";
  const late = !closed && o.minutes > PROMISED_MIN;

  let code: keyof typeof reasons = "NONE";
  if (closed) code = "COMPLETED";
  else if (o.status === "PLACED" && !o.paid) code = "PAYMENT_PENDING";
  else if (o.status === "READY" && !o.hasRider) code = o.expiredOffers ? "OFFERS_UNANSWERED" : "NO_RIDER_AVAILABLE";
  else if (late && o.status === "ACCEPTED") code = "PREPARATION_DELAY";
  else if (late && o.status === "READY") code = "AWAITING_PICKUP";
  else if (late && o.status === "PICKED_UP") code = "IN_TRANSIT_DELAY";

  return { is_late: late, reason_code: code, explanation: reasons[code] };
}