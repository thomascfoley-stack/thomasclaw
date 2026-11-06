import { router, createCallerFactory } from "./trpc";
import { healthRouter } from "./routers/health";
import { trustclawRouter } from "./routers/trustclaw";
import { toolkitsRouter } from "./routers/toolkits";
import { radarRouter } from "./routers/radar";
import { assistantRouter } from "./routers/assistant";
import { officeRouter } from "./routers/office";
import { sdrRouter } from "./routers/sdr";
import { mcpRouter } from "./routers/mcp";

export const appRouter = router({
  health: healthRouter,
  trustclaw: trustclawRouter,
  toolkits: toolkitsRouter,
  radar: radarRouter,
  assistant: assistantRouter,
  office: officeRouter,
  sdr: sdrRouter,
  mcp: mcpRouter,
});

export type AppRouter = typeof appRouter;
export const createCaller = createCallerFactory(appRouter);
