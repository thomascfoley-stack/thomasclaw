"use client";

import { trpc } from "~/clients/trpc";
import { trpcToastOnError } from "~/components/core/toast-notifications";
import { NO_PERSONALITY } from "~/server/api/routers/trustclaw/agent/chat-agent";

// One chat's own personality and memory bucket (see chat-agent.ts), with an
// optimistic setter. Without a conversation id there is nothing to read.
export function useChatAgent(conversationId: string | undefined) {
  const utils = trpc.useUtils();
  const { data } = trpc.trustclaw.getConversations.useQuery(undefined, {
    enabled: conversationId !== undefined,
  });
  const chat = data?.conversations.find((c) => c.id === conversationId);

  const mutation = trpc.trustclaw.setConversationAgent.useMutation({
    onMutate: async (input) => {
      await utils.trustclaw.getConversations.cancel();
      const previous = utils.trustclaw.getConversations.getData();
      utils.trustclaw.getConversations.setData(undefined, (old) =>
        old
          ? {
              ...old,
              conversations: old.conversations.map((c) =>
                c.id === input.id
                  ? {
                      ...c,
                      ...(input.personalityId !== undefined && {
                        personalityId: input.personalityId ?? NO_PERSONALITY,
                      }),
                      ...(input.memoryBucket && {
                        memoryBucket: input.memoryBucket,
                      }),
                    }
                  : c,
              ),
            }
          : old,
      );
      return { previous };
    },
    onError: (error, _input, context) => {
      if (context?.previous) {
        utils.trustclaw.getConversations.setData(undefined, context.previous);
      }
      trpcToastOnError(error);
    },
    onSettled: () => void utils.trustclaw.getConversations.invalidate(),
  });

  return {
    personalityId: chat?.personalityId ?? null,
    memoryBucket: chat?.memoryBucket ?? null,
    isPending: mutation.isPending,
    setPersonality: (personalityId: string | null) =>
      conversationId
        ? mutation.mutateAsync({ id: conversationId, personalityId })
        : Promise.resolve(undefined),
    setBucket: (memoryBucket: string) =>
      conversationId
        ? mutation.mutateAsync({ id: conversationId, memoryBucket })
        : Promise.resolve(undefined),
  };
}
