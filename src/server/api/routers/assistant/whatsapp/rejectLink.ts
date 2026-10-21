import { instanceIdForUser } from "~/server/api/routers/trustclaw/knowledge-service";
import { rejectWhatsAppLink } from "~/server/assistant/channels/whatsapp-link";
import { identityIdInput } from "~/server/assistant/channels/whatsapp-link.schema";
import { assistantProcedure } from "../assistant-procedure";

export const rejectLink = assistantProcedure
  .input(identityIdInput)
  .mutation(async ({ ctx, input }) => {
    const instanceId = await instanceIdForUser(ctx.session.user.id);
    await rejectWhatsAppLink(instanceId, input.identityId);
    return { ok: true as const };
  });
