import { instanceIdForUser } from "~/server/api/routers/trustclaw/knowledge-service";
import { createWhatsAppLinkCode } from "~/server/assistant/channels/whatsapp-link";
import {
  createLinkCodeInput,
  createLinkCodeOutput,
} from "~/server/assistant/channels/whatsapp-link.schema";
import { assistantProcedure } from "../assistant-procedure";

export const createLinkCode = assistantProcedure
  .input(createLinkCodeInput)
  .output(createLinkCodeOutput)
  .mutation(async ({ ctx }) => {
    const instanceId = await instanceIdForUser(ctx.session.user.id);
    return createWhatsAppLinkCode(instanceId);
  });
