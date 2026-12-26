import { km } from "../tracking/eta.js";

const BATCH_DROP_KM = 2;

type Partner = { riderId: string | null; lat: number | null; lng: number | null };

// riders already heading to a nearby drop go first; otherwise nearest-first is kept
export function preferBatch(nearby: string[], partners: Partner[], drop: { lat: number | null; lng: number | null }) {
  const { lat, lng } = drop;
  if (lat == null || lng == null) return nearby;

  const batch = new Set(
    partners
      .filter((p) => p.lat != null && p.lng != null && km({ lat, lng }, { lat: p.lat, lng: p.lng }) <= BATCH_DROP_KM)
      .map((p) => p.riderId),
  );
  return [...nearby.filter((id) => batch.has(id)), ...nearby.filter((id) => !batch.has(id))];
}