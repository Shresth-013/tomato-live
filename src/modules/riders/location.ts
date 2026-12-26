import { redis } from "../../redis.js";

export const GEO_KEY = "riders:geo";
export const SEEN_KEY = "riders:seen";

export async function saveLocation(riderId: string, lat: number, lng: number) {
  await redis.multi()
  .geoadd(GEO_KEY, lng, lat, riderId)
  .zadd(SEEN_KEY, Date.now(), riderId)
  .publish(`rider:${riderId}`, JSON.stringify({ lat, lng }))
  .exec();
}

// atomic, so a ping arriving mid-sweep can't be wiped out
const SWEEP = `
local ids = redis.call('ZRANGEBYSCORE', KEYS[1], '-inf', ARGV[1])
for _, id in ipairs(ids) do
  redis.call('ZREM', KEYS[1], id)
  redis.call('ZREM', KEYS[2], id)
end
return #ids
`;

export function sweepOfflineRiders() {
  return redis.eval(SWEEP, 2, SEEN_KEY, GEO_KEY, Date.now() - 60_000);
}