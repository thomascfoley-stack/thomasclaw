import { router } from "~/server/api/trpc";
import { correctMemory } from "./correctMemory";
import { createReplyDraft } from "./createReplyDraft";
import { forgetMemory } from "./forgetMemory";
import { getBrief } from "./getBrief";
import { getPrepConsent } from "./getPrepConsent";
import { grantPrepConsent } from "./grantPrepConsent";
import { prepareMeetings } from "./prepareMeetings";
import { recallMemories } from "./recallMemories";
import { revokePrepConsent } from "./revokePrepConsent";
import { saveMemory } from "./saveMemory";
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
  saveMemory,
  recallMemories,
  correctMemory,
  forgetMemory,
});
