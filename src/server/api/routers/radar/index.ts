import { router } from "~/server/api/trpc";
import { addRep } from "./addRep";
import { excludeRep } from "./excludeRep";
import { getAccounts } from "./getAccounts";
import { getCeoLeads } from "./getCeoLeads";
import { getFeed } from "./getFeed";
import { getRepEvents } from "./getRepEvents";
import { getReps } from "./getReps";
import { getSettings } from "./getSettings";
import { getSignalQuality } from "./getSignalQuality";
import { getSummary } from "./getSummary";
import { postHeldSignals } from "./postHeldSignals";
import { recheckSignals } from "./recheckSignals";
import { restoreRep } from "./restoreRep";
import { runRosterRefreshNow } from "./runRosterRefreshNow";
import { runScanNow } from "./runScanNow";
import { sendSlackTest } from "./sendSlackTest";
import { setCompanyIcpFit } from "./setCompanyIcpFit";
import { setSlackSender } from "./setSlackSender";
import { syncNow } from "./syncNow";
import { updateSettings } from "./updateSettings";

// Competitor Deal Radar (docs/competitor-radar.md, WP3). Every procedure
// uses radarProcedure (verified HydraDB accounts only).
export const radarRouter = router({
  getSummary,
  getAccounts,
  getFeed,
  getCeoLeads,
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
});
