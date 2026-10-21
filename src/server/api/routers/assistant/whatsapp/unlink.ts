import { instanceIdForUser } from "~/server/api/routers/trustclaw/knowledge-service";
import { unlinkWhatsApp } from "~/server/assistant/channels/whatsapp-link";
import { assistantProcedure } from "../assistant-procedure";

export const unlink = assistantProcedure.mutation(async ({ ctx }) => {
  const instanceId = await instanceIdForUser(ctx.session.user.id);
  await unlinkWhatsApp(instanceId);
  return { ok: true as const };
});
