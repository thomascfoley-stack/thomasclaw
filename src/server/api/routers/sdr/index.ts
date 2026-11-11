import { router } from "~/server/api/trpc";
import { assignCampaign } from "./assignCampaign";
import { getCampaigns } from "./getCampaigns";
import { getLedger } from "./getLedger";
import { getOverview } from "./getOverview";
import { getRuns } from "./getRuns";
import { launchCampaign } from "./launchCampaign";
import { runLaneNow } from "./runLaneNow";
import { setCampaignStatus } from "./setCampaignStatus";
import { setKeys } from "./setKeys";
import { setPaused } from "./setPaused";
import { testConnections } from "./testConnections";
import { updateLane } from "./updateLane";
import { updateSettings } from "./updateSettings";

// The HydraDB SDR command center (docs/sdr.md). Every procedure uses
// sdrProcedure (SDR_ENABLED plus the SDR allow-list).
export const sdrRouter = router({
  getOverview,
  getRuns,
  getLedger,
  getCampaigns,
  setPaused,
  updateSettings,
  updateLane,
  setKeys,
  testConnections,
  runLaneNow,
  launchCampaign,
  setCampaignStatus,
  assignCampaign,
});
