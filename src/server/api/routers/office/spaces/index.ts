import { router } from "~/server/api/trpc";
import { acceptInvite } from "./acceptInvite";
import { company } from "./company";
import { create } from "./create";
import { deleteItem } from "./deleteItem";
import { get } from "./get";
import { getGraph } from "./getGraph";
import { getLog } from "./getLog";
import { getOffice } from "./getOffice";
import { getSmokeBreaks } from "./getSmokeBreaks";
import { invite } from "./invite";
import { leave } from "./leave";
import { list } from "./list";
import { listItems } from "./listItems";
import { mySeats } from "./mySeats";
import { previewInvite } from "./previewInvite";
import { removeMember } from "./removeMember";
import { revokeInvite } from "./revokeInvite";
import { runSmokeBreakNow } from "./runSmokeBreakNow";
import { search } from "./search";
import { seat } from "./seat";
import { setSettings } from "./setSettings";
import { setSharing } from "./setSharing";
import { share } from "./share";
import { shareTaskResult } from "./shareTaskResult";
import { shareToCompany } from "./shareToCompany";
import { unseat } from "./unseat";
import { uploadFile } from "./uploadFile";

// Spaces (docs/bot-office.md): every procedure goes through
// requireSpaceMember, the single membership check.
export const spacesRouter = router({
  list,
  company,
  create,
  get,
  getOffice,
  invite,
  previewInvite,
  acceptInvite,
  revokeInvite,
  removeMember,
  leave,
  seat,
  unseat,
  setSharing,
  mySeats,
  share,
  shareTaskResult,
  shareToCompany,
  uploadFile,
  listItems,
  deleteItem,
  search,
  getLog,
  getGraph,
  getSmokeBreaks,
  runSmokeBreakNow,
  setSettings,
});
