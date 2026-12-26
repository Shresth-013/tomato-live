import type { Status } from "../orders/state-machine.js";

export type Point = { lat: number; lng: number };

const SPEED_KMH = 20;
const PREP_MIN = 15;
const DEFAULT_LEG_KM = 3; // used when the order has no drop point

export function km(a: Point, b: Point) {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

const travel = (distanceKm: number) => (distanceKm / SPEED_KMH) * 3600;

export function etaSeconds(status: Status, createdAt: Date, restaurant: Point, drop: Point | null, rider: Point | null) {
  if (status === "DELIVERED" || status === "CANCELLED") return null;

  if (status === "PICKED_UP") {
    return Math.round(travel(rider && drop ? km(rider, drop) : DEFAULT_LEG_KM));
  }

  const toDrop = travel(drop ? km(restaurant, drop) : DEFAULT_LEG_KM);
  const toRestaurant = travel(rider ? km(rider, restaurant) : DEFAULT_LEG_KM);
  const minutesGone = (Date.now() - createdAt.getTime()) / 60_000;
  const prep = status === "READY" ? 0 : Math.max(2, PREP_MIN - minutesGone) * 60;

  return Math.round(Math.max(prep, toRestaurant) + toDrop);
}