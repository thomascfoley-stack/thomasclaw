"use client";

import type { UIMessage } from "@ai-sdk/react";
import { trpc } from "~/clients/trpc";
import { ErrorDisplay } from "~/components/core/error-display";
import { TrustClawChatSkeleton } from "./trustclaw-chat.skeleton";
import { ChatView } from "./chat-view";
import { conversationsPoll } from "../conversation-poll";

interface TrustClawChatProps {
  // A specific chat instead of the active one: a thread beside its parent.
  conversationId?: string;
  threadParentId?: string;
}

export function TrustClawChat({
  conversationId,
  threadParentId,
}: TrustClawChatProps = {}) {
  // The chat list looks for news too, but on a phone it is closed.
  const conversationsQuery = trpc.trustclaw.getConversations.useQuery(
    undefined,
    {
      refetchInterval: (query) =>
        conversationsPoll(query.state.data?.conversations),
    },
  );
  const activeConversationId =
    conversationId ?? conversationsQuery.data?.activeConversationId;
  const threadsQuery = trpc.trustclaw.getThreads.useQuery(
    { conversationId: threadParentId ?? "" },
    { enabled: !!threadParentId },
  );

  const historyQuery = trpc.trustclaw.getHistory.useInfiniteQuery(
    { limit: 30, conversationId: activeConversationId ?? undefined },
    {
      getNextPageParam: (lastPage) => lastPage.nextCursor,
      enabled: !!activeConversationId,
      // Coming back to a chat always looks for what was said meanwhile, the
      // question just sent included. (refetchOnMount wouldn't: switching
      // chats changes this query's key, it doesn't mount a new one.)
      staleTime: 0,
    },
  );

  const streamingQuery = trpc.trustclaw.getStreamingMessage.useQuery(
    { conversationId: activeConversationId ?? "" },
    {
      refetchOnWindowFocus: "always",
      enabled: !!activeConversationId,
    },
  );

  if (conversationsQuery.error || historyQuery.error || streamingQuery.error) {
    return (
      <ErrorDisplay
        message={
          conversationsQuery.error?.message ??
          historyQuery.error?.message ??
          streamingQuery.error?.message ??
          "Failed to load chat."
        }
        retryText="Try again"
        onRetry={() => {
          void conversationsQuery.refetch();
          void historyQuery.refetch();
          void streamingQuery.refetch();
        }}
      />
    );
  }

  if (!activeConversationId || !historyQuery.data || streamingQuery.isLoading) {
    return <TrustClawChatSkeleton />;
  }

  const pages = historyQuery.data.pages;
  const allHistoryMessages = [...pages].reverse().flatMap((p) => p.messages);

  // Direct mapping - DB content is already UIMessage parts format.
  // Skip orphaned rows (empty content) left behind if a stream errored/aborted
  // before its assistant row was filled in - they would render as invisible
  // zero-height bubbles.
  const initialMessages: UIMessage[] = allHistoryMessages
    .filter((msg) => Array.isArray(msg.content) && msg.content.length > 0)
    .map((msg) => ({
      id: msg.id,
      role: msg.role,
      parts: msg.content as UIMessage["parts"],
      // Timestamp + token totals ride along for the message footers. Live
      // streamed messages have no metadata until the post-finish refetch.
      metadata: {
        createdAt: msg.createdAt.toISOString(),
        inputTokens: msg.inputTokens,
        outputTokens: msg.outputTokens,
      },
    }));

  const streamId = streamingQuery.data?.messageId ?? null;

  const activeConversation = threadParentId
    ? threadsQuery.data?.threads.find((t) => t.id === activeConversationId)
    : conversationsQuery.data?.conversations.find(
        (c) => c.id === activeConversationId,
      );
  const backgroundRunActive =
    !!activeConversation?.activeRunStartedAt &&
    Date.now() - new Date(activeConversation.activeRunStartedAt).getTime() <
      5 * 60 * 1000;

  return (
    <ChatView
      key={activeConversationId}
      conversationId={activeConversationId}
      compact={!!threadParentId}
      backgroundRunActive={backgroundRunActive}
      lastMessageAt={activeConversation?.lastMessageAt}
      initialMessages={initialMessages}
      streamId={streamId}
      historyPageCount={pages.length}
      fetchOlderMessages={() => void historyQuery.fetchNextPage()}
      hasOlderMessages={historyQuery.hasNextPage ?? false}
      isFetchingOlderMessages={historyQuery.isFetchingNextPage}
    />
  );
}
