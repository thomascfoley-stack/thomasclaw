import { router } from "~/server/api/trpc";
import { getDraftSendView } from "./getDraftSendView";
import { getSendAccess } from "./getSendAccess";
import { sendDraft } from "./sendDraft";

export const sendRouter = router({
  getAccess: getSendAccess,
  getView: getDraftSendView,
  sendDraft,
});
