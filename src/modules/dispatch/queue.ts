import { Queue, Worker } from "bullmq";
import { and, eq, isNull } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import { db } from "../../db/client.js";
import { orders } from "../../db/schema.js";
import { dispatchOrder, OFFER_MS } from "./engine.js";

const url = new URL(process.env.REDIS_URL!);
const connection = {
  host: url.hostname,
  port: Number(url.port || 6379),
  username: url.username || undefined,
  password: url.password || undefined,
  ...(url.protocol === "rediss:" && { tls: {} }),
};

const queue = new Queue<{ orderId: string }>("dispatch", {
  connection,
  defaultJobOptions: { removeOnComplete: true, removeOnFail: 100 },
});

// lets the sweeper leave the database asleep when nothing is waiting
let hasWaiting = true;

export async function enqueueDispatch(orderId: string, delay = 0) {
  hasWaiting = true;
  await queue.add("dispatch", { orderId }, { delay });
}

async function sweep() {
  if (!hasWaiting) return;
  hasWaiting = false;
  const waiting = await db
    .select({ id: orders.id })
    .from(orders)
    .where(and(eq(orders.status, "READY"), isNull(orders.riderId)));
  for (const { id } of waiting) await enqueueDispatch(id);
}

export function startDispatch(log: FastifyBaseLogger) {
  const worker = new Worker<{ orderId: string }>(
    "dispatch",
    async (job) => {
      // the delayed job is the offer timeout: it expires the offer and tries the next rider
      if (await dispatchOrder(job.data.orderId)) await enqueueDispatch(job.data.orderId, OFFER_MS + 500);
    },
    { connection, concurrency: 10 },
  );
  worker.on("error", (err) => log.error(err));
  worker.on("failed", (_job, err) => log.error(err));

  // retries orders with no rider and recovers if Redis loses its jobs
  setInterval(() => sweep().catch((err) => { hasWaiting = true; log.error(err); }), 5000);
}