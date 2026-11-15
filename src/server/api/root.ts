import { router, createCallerFactory } from "./trpc";
import { healthRouter } from "./routers/health";
import { trustclawRouter } from "./routers/trustclaw";
import { toolkitsRouter } from "./routers/toolkits";
import { radarRouter } from "./routers/radar";
import { officeRouter } from "./routers/office";
import { sdrRouter } from "./routers/sdr";
import { mcpRouter } from "./routers/mcp";
import { sourcesRouter } from "./routers/sources";
import { sendRouter } from "./routers/send";
import { labRouter } from "./routers/lab";

export const appRouter = router({
  health: healthRouter,
  trustclaw: trustclawRouter,
  toolkits: toolkitsRouter,
  radar: radarRouter,
  office: officeRouter,
  sdr: sdrRouter,
  mcp: mcpRouter,
  sources: sourcesRouter,
  send: sendRouter,
  lab: labRouter,
});

export type AppRouter = typeof appRouter;
export const createCaller = createCallerFactory(appRouter);
