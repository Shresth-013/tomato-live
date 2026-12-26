import { redis } from "../../redis.js";

type Listener = (message: string) => void;

const listeners = new Map<string, Set<Listener>>();
const subscriber = redis.duplicate(); // one shared connection for all streams
subscriber.on("error", (err) => console.error("Redis subscriber:", err.message));
subscriber.on("message", (channel: string, message: string) => {
  listeners.get(channel)?.forEach((fn) => fn(message));
});

export async function subscribe(channel: string, fn: Listener) {
  const set = listeners.get(channel) ?? new Set<Listener>();
  listeners.set(channel, set.add(fn));
  await subscriber.subscribe(channel);

  return () => {
    set.delete(fn);
    if (set.size === 0 && listeners.get(channel) === set) {
      listeners.delete(channel);
      void subscriber.unsubscribe(channel);
    }
  };
}

export const publishOrder = (orderId: string) => redis.publish(`order:${orderId}`, "changed");