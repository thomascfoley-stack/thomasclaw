import { instanceIdForUser } from "~/server/api/routers/trustclaw/knowledge-service";
import { getWhatsAppLinkState } from "~/server/assistant/channels/whatsapp-link";
import { whatsAppLinkState } from "~/server/assistant/channels/whatsapp-link.schema";
import { assistantProcedure } from "../assistant-procedure";

export const getLinkState = assistantProcedure
  .output(whatsAppLinkState)
  .query(async ({ ctx }) => {
    const instanceId = await instanceIdForUser(ctx.session.user.id);
    return getWhatsAppLinkState(instanceId);
  });
