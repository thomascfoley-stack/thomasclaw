import { instanceIdForUser } from "~/server/api/routers/trustclaw/knowledge-service";
import { findOrCreateAssistantConversationId } from "~/server/assistant/thread/conversation";
import { assistantProcedure } from "../assistant-procedure";

// The Assistant thread's id without switching the web app's active chat -
// what the native app opens.
export const ensureThread = assistantProcedure.mutation(async ({ ctx }) => {
  const instanceId = await instanceIdForUser(ctx.session.user.id);
  const conversationId = await findOrCreateAssistantConversationId(instanceId);
  return { conversationId };
});
