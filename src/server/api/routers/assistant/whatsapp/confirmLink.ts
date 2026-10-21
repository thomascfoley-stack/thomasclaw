import { instanceIdForUser } from "~/server/api/routers/trustclaw/knowledge-service";
import { confirmWhatsAppLink } from "~/server/assistant/channels/whatsapp-link";
import { identityIdInput } from "~/server/assistant/channels/whatsapp-link.schema";
import { assistantProcedure } from "../assistant-procedure";

export const confirmLink = assistantProcedure
  .input(identityIdInput)
  .mutation(async ({ ctx, input }) => {
    const instanceId = await instanceIdForUser(ctx.session.user.id);
    await confirmWhatsAppLink(
      instanceId,
      input.identityId,
      ctx.session.session.createdAt,
    );
    return { ok: true as const };
  });
