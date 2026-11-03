import { router } from "~/server/api/trpc";
import { briefRouter } from "./brief";
import { correctMemory } from "./correctMemory";
import { createReplyDraft } from "./createReplyDraft";
import { devicesRouter } from "./devices";
import { forgetMemory } from "./forgetMemory";
import { getBrief } from "./getBrief";
import { getPrepConsent } from "./getPrepConsent";
import { grantPrepConsent } from "./grantPrepConsent";
import { prepareMeetings } from "./prepareMeetings";
import { recallMemories } from "./recallMemories";
import { revokePrepConsent } from "./revokePrepConsent";
import { saveMemory } from "./saveMemory";
import { sendRouter } from "./send";
import { sourcesRouter } from "./sources";
import { threadRouter } from "./thread";
import { whatsappRouter } from "./whatsapp";

export const assistantRouter = router({
  getBrief,
  brief: briefRouter,
  sources: sourcesRouter,
  thread: threadRouter,
  whatsapp: whatsappRouter,
  devices: devicesRouter,
  getPrepConsent,
  grantPrepConsent,
  revokePrepConsent,
  prepareMeetings,
  createReplyDraft,
  send: sendRouter,
  saveMemory,
  recallMemories,
  correctMemory,
  forgetMemory,
});
