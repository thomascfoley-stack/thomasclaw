import { router } from "~/server/api/trpc";
import { authorize } from "./authorize";
import { disconnectApps } from "./disconnectApps";

// The MCP connector's consent screen (/oauth/authorize), and taking it back.
export const mcpRouter = router({
  authorize,
  disconnectApps,
});
