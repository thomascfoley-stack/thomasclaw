import { router } from "~/server/api/trpc";
import { getBrief } from "./getBrief";

export const assistantRouter = router({ getBrief });
