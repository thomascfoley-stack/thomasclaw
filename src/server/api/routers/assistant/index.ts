import { router } from "~/server/api/trpc";
import { getBrief } from "./getBrief";
import { sourcesRouter } from "./sources";
import { threadRouter } from "./thread";

export const assistantRouter = router({
  getBrief,
  sources: sourcesRouter,
  thread: threadRouter,
});
