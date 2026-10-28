import { router } from "~/server/api/trpc";
import { connectFeed } from "./connectFeed";
import { disconnectFeed } from "./disconnectFeed";
import { getFeed } from "./getFeed";
import { getOffice } from "./getOffice";
import { getSmokeBreaks } from "./getSmokeBreaks";
import { runSmokeBreakNow } from "./runSmokeBreakNow";
import { setSmokeBreakSettings } from "./setSmokeBreakSettings";

export const officeRouter = router({
  getOffice,
  getFeed,
  connectFeed,
  disconnectFeed,
  getSmokeBreaks,
  runSmokeBreakNow,
  setSmokeBreakSettings,
});
