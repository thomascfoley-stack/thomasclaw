import { router } from "~/server/api/trpc";
import { createAgentPass } from "./createAgentPass";
import { disconnectFeed } from "./disconnectFeed";
import { getFeed } from "./getFeed";
import { getOffice } from "./getOffice";
import { getSmokeBreaks } from "./getSmokeBreaks";
import { revokeAgentPass } from "./revokeAgentPass";
import { runSmokeBreakNow } from "./runSmokeBreakNow";
import { setSmokeBreakSettings } from "./setSmokeBreakSettings";
import { spacesRouter } from "./spaces";

export const officeRouter = router({
  getOffice,
  getFeed,
  createAgentPass,
  revokeAgentPass,
  disconnectFeed,
  getSmokeBreaks,
  runSmokeBreakNow,
  setSmokeBreakSettings,
  spaces: spacesRouter,
});
