import { router } from "~/server/api/trpc";
import { authorize } from "./authorize";

// The MCP connector's consent screen (/oauth/authorize).
export const mcpRouter = router({
  authorize,
});
