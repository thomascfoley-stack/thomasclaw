import { router } from "~/server/api/trpc";
import { getBrief } from "./getBrief";
import { sourcesRouter } from "./sources";

export const assistantRouter = router({ getBrief, sources: sourcesRouter });
