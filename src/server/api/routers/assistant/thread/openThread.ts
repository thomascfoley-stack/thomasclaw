import { db } from "~/server/clients/db";
import { instanceIdForUser } from "~/server/api/routers/trustclaw/knowledge-service";
import { findOrCreateAssistantConversationId } from "~/server/assistant/thread/conversation";
import { assistantProcedure } from "../assistant-procedure";

// Makes the Assistant thread the active web conversation and returns its id.
export const openThread = assistantProcedure.mutation(async ({ ctx }) => {
  const instanceId = await instanceIdForUser(ctx.session.user.id);
  const conversationId = await findOrCreateAssistantConversationId(instanceId);
  await db.composioClawInstance.update({
    where: { id: instanceId },
    data: { activeConversationId: conversationId },
  });
  return { conversationId };
});
