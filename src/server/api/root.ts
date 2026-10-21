import { router, createCallerFactory } from "./trpc";
import { healthRouter } from "./routers/health";
import { trustclawRouter } from "./routers/trustclaw";
import { toolkitsRouter } from "./routers/toolkits";
import { radarRouter } from "./routers/radar";
import { assistantRouter } from "./routers/assistant";

export const appRouter = router({
  health: healthRouter,
  trustclaw: trustclawRouter,
  toolkits: toolkitsRouter,
  radar: radarRouter,
  assistant: assistantRouter,
});

export type AppRouter = typeof appRouter;
export const createCaller = createCallerFactory(appRouter);
