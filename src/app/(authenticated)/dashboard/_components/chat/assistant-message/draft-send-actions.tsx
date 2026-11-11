"use client";

import { trpc } from "~/clients/trpc";
import { SendDraftDialog } from "~/app/(authenticated)/dashboard/_components/chat/assistant-message/send/send-draft-dialog";

// Send buttons under a Gmail draft the agent created. The server decides
// whether they show (the sends gate, and this conversation being the
// caller's own); the tap previews the draft and sends it exactly once.
export function DraftSendActions({
  conversationId,
  draftIds,
}: {
  conversationId: string;
  draftIds: string[];
}) {
  const access = trpc.send.getAccess.useQuery(
    { conversationId },
    { retry: false },
  );
  if (!access.data?.enabled) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {draftIds.map((draftId, index) => (
        <SendDraftDialog
          key={draftId}
          draftId={draftId}
          label={draftIds.length > 1 ? `Send draft ${index + 1}` : "Send draft"}
        />
      ))}
    </div>
  );
}
