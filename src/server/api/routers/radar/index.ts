import { router } from "~/server/api/trpc";
import { addCompetitor } from "./addCompetitor";
import { addRep } from "./addRep";
import { approveAction } from "./approveAction";
import { cancelAction } from "./cancelAction";
import { deleteCategory } from "./deleteCategory";
import { excludeRep } from "./excludeRep";
import { getAccount } from "./getAccount";
import { getCategories } from "./getCategories";
import { getCompetitors } from "./getCompetitors";
import { getMarkedAccounts } from "./getMarkedAccounts";
import { getFeed } from "./getFeed";
import { getQueue } from "./getQueue";
import { getRepEvents } from "./getRepEvents";
import { getReps } from "./getReps";
import { getSettings } from "./getSettings";
import { getSignalQuality } from "./getSignalQuality";
import { getSummary } from "./getSummary";
import { markAccounts } from "./markAccounts";
import { markTouchDone } from "./markTouchDone";
import { matchCompanyList } from "./matchCompanyList";
import { matchCrmAccounts } from "./matchCrmAccounts";
import { postHeldSignals } from "./postHeldSignals";
import { recheckSignals } from "./recheckSignals";
import { refreshCompetitorRoster } from "./refreshCompetitorRoster";
import { requestDraft } from "./requestDraft";
import { restoreRep } from "./restoreRep";
import { runRosterRefreshNow } from "./runRosterRefreshNow";
import { runScanNow } from "./runScanNow";
import { sendSlackTest } from "./sendSlackTest";
import { setCompanyIcpFit } from "./setCompanyIcpFit";
import { setCompetitorActive } from "./setCompetitorActive";
import { setSlackSender } from "./setSlackSender";
import { setTriage } from "./setTriage";
import { shareAccountToSlack } from "./shareAccountToSlack";
import { shareBrief } from "./shareBrief";
import { syncNow } from "./syncNow";
import { unmarkAccount } from "./unmarkAccount";
import { updateCompetitor } from "./updateCompetitor";
import { updateDraft } from "./updateDraft";
import { upsertCategory } from "./upsertCategory";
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
  getCompetitors,
  addCompetitor,
  updateCompetitor,
  setCompetitorActive,
  refreshCompetitorRoster,
  getCategories,
  markAccounts,
  unmarkAccount,
  matchCompanyList,
  matchCrmAccounts,
  getMarkedAccounts,
  upsertCategory,
  deleteCategory,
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
