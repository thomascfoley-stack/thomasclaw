import { router } from "~/server/api/trpc";
import { getLedger } from "./getLedger";
import { getOverview } from "./getOverview";
import { getRuns } from "./getRuns";
import { runLaneNow } from "./runLaneNow";
import { setKeys } from "./setKeys";
import { setPaused } from "./setPaused";
import { testConnections } from "./testConnections";
import { updateSettings } from "./updateSettings";

// The HydraDB SDR command center (docs/sdr.md). Every procedure uses
// sdrProcedure (SDR_ENABLED plus the SDR allow-list).
export const sdrRouter = router({
  getOverview,
  getRuns,
  getLedger,
  setPaused,
  updateSettings,
  setKeys,
  testConnections,
  runLaneNow,
});
