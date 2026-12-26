import { buildApp } from "./app.js";
import { sweepOfflineRiders } from "./modules/riders/location.js";
import { startDispatch } from "./modules/dispatch/queue.js";
import { seedAdmin } from "./modules/auth/seed-admin.js";



const app = buildApp();
const port = Number(process.env.PORT ?? 3000);


await seedAdmin();

try {
  await app.listen({ port, host: "0.0.0.0" });
} catch (err) {
  app.log.error(err);
  process.exit(1);
}

startDispatch(app.log);

setInterval(() => sweepOfflineRiders().catch((err) => app.log.error(err)), 5000);