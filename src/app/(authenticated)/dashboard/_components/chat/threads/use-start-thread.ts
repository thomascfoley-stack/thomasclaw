"use client";

import { trpc } from "~/clients/trpc";
import { showTrpcErrorToast } from "~/components/core/toast-notifications";
import { useThreadStore } from "./thread-store";

interface StartOptions {
  // The message the thread replies to; none for a thread from the composer.
  messageId?: string;
  // Text to send as the thread's first message.
  draft?: string;
}

// Opens (or reopens) a thread off a chat and shows it beside the chat.
export function useStartThread(conversationId: string) {
  const utils = trpc.useUtils();
  const openThread = useThreadStore((s) => s.openThread);
  const mutation = trpc.trustclaw.startThread.useMutation();

  // Resolves true once the thread is open, false when it couldn't be made.
  const start = async ({
    messageId,
    draft,
  }: StartOptions = {}): Promise<boolean> => {
    try {
      const thread = await mutation.mutateAsync({
        conversationId,
        messageId,
        title: draft ? draft.slice(0, 60) : undefined,
      });
      openThread({ parentId: conversationId, threadId: thread.id, draft });
      void utils.trustclaw.getThreads.invalidate({ conversationId });
      return true;
    } catch (error) {
      showTrpcErrorToast(error);
      return false;
    }
  };

  return { start, pending: mutation.isPending };
}
