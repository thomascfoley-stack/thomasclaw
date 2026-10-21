import { router } from "~/server/api/trpc";
import { addRep } from "./addRep";
import { approveAction } from "./approveAction";
import { cancelAction } from "./cancelAction";
import { excludeRep } from "./excludeRep";
import { getAccount } from "./getAccount";
import { getFeed } from "./getFeed";
import { getQueue } from "./getQueue";
import { getRepEvents } from "./getRepEvents";
import { getReps } from "./getReps";
import { getSettings } from "./getSettings";
import { getSignalQuality } from "./getSignalQuality";
import { getSummary } from "./getSummary";
import { markTouchDone } from "./markTouchDone";
import { postHeldSignals } from "./postHeldSignals";
import { recheckSignals } from "./recheckSignals";
import { requestDraft } from "./requestDraft";
import { restoreRep } from "./restoreRep";
import { runRosterRefreshNow } from "./runRosterRefreshNow";
import { runScanNow } from "./runScanNow";
import { sendSlackTest } from "./sendSlackTest";
import { setCompanyIcpFit } from "./setCompanyIcpFit";
import { setSlackSender } from "./setSlackSender";
import { setTriage } from "./setTriage";
import { shareAccountToSlack } from "./shareAccountToSlack";
import { shareBrief } from "./shareBrief";
import { syncNow } from "./syncNow";
import { updateDraft } from "./updateDraft";
import { updateSettings } from "./updateSettings";

// Competitor Deal Radar (docs/competitor-radar.md, WP3). Every procedure
// uses radarProcedure (verified HydraDB accounts only).
export const radarRouter = router({
  getSummary,
  getQueue,
  getAccount,
  getFeed,
  getReps,
  getRepEvents,
  getSettings,
  updateSettings,
  setSlackSender,
  sendSlackTest,
  excludeRep,
  restoreRep,
  addRep,
  syncNow,
  runScanNow,
  runRosterRefreshNow,
  setCompanyIcpFit,
  getSignalQuality,
  recheckSignals,
  postHeldSignals,
  setTriage,
  shareAccountToSlack,
  shareBrief,
  approveAction,
  cancelAction,
  markTouchDone,
  requestDraft,
  updateDraft,
});
