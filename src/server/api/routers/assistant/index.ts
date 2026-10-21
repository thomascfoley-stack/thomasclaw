import { router } from "~/server/api/trpc";
import { createReplyDraft } from "./createReplyDraft";
import { getBrief } from "./getBrief";
import { getPrepConsent } from "./getPrepConsent";
import { grantPrepConsent } from "./grantPrepConsent";
import { prepareMeetings } from "./prepareMeetings";
import { revokePrepConsent } from "./revokePrepConsent";
import { sourcesRouter } from "./sources";
import { threadRouter } from "./thread";

export const assistantRouter = router({
  getBrief,
  sources: sourcesRouter,
  thread: threadRouter,
  getPrepConsent,
  grantPrepConsent,
  revokePrepConsent,
  prepareMeetings,
  createReplyDraft,
});
