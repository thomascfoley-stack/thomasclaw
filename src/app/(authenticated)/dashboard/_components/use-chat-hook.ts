"use client";

import { useState, useRef, useCallback, useMemo, useEffect } from "react";
import { useChat } from "@ai-sdk/react";
import type { UIMessage } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { z } from "zod";
import { trpc } from "~/clients/trpc";
import { showErrorToast } from "~/components/core/toast-notifications";
import { leaveForLogin } from "~/lib/leave-page";
import { returnToDraft } from "./chat/chat-draft";
import { chatErrorToast } from "./chat/chat-error";

const steerResponse = z.object({
  accepted: z.boolean(),
  id: z.string().optional(),
});

export type ChatFilePart = {
  type: "file";
  mediaType: string;
  url: string;
  filename: string;
};

export function useChatHook({
  initialMessages,
  streamId,
  conversationId,
}: {
  initialMessages: UIMessage[];
  streamId: string | null;
  conversationId: string;
}) {
  const utils = trpc.useUtils();
  const seededRef = useRef(false);
  const [isSeeded, setIsSeeded] = useState(false);

  // The last message sent, until the server has taken it.
  const unsentRef = useRef("");

  const transport = useMemo(() => {
    return new DefaultChatTransport({
      api: "/api/chat",
      fetch: async (input, init) => {
        const response = await fetch(input, init);
        // Signed out: the message waits in the composer until they are back.
        if (response.status === 401) {
          returnToDraft(conversationId, unsentRef.current);
          leaveForLogin();
        }
        return response;
      },
      // Pin every send to the session this view is showing, so a sidebar
      // switch elsewhere can't reroute an in-flight message.
      body: { conversationId },
      // The server loads the chat itself and reads only the newest user
      // message. Sending the rest too would leave attachments less room than
      // the 3MB they are promised (see chat-input.tsx).
      prepareSendMessagesRequest: ({ id, messages, trigger, body }) => ({
        body: {
          ...body,
          id,
          trigger,
          messages: messages.slice(
            messages.map((message) => message.role).lastIndexOf("user"),
          ),
        },
      }),
      prepareReconnectToStreamRequest: () => {
        return {
          api: `/api/chat?streamId=${streamId}&conversationId=${conversationId}`,
        };
      },
    });
  }, [streamId, conversationId]);

  // Resume is a MOUNT decision: flipping it true mid-run (a focus refetch
  // returning the streamId while the local POST stream is live) started a
  // second concurrent reader replaying the same chunks into the message list.
  const resumeOnMountRef = useRef(streamId !== null);

  const chat = useChat({
    // Per-conversation id so each chat has its own client store. With a shared
    // id, a run streaming in one chat marks ALL chats as "streaming" and blocks
    // their inputs - so you couldn't start a second job while one was running.
    id: `chat-${conversationId}`,
    transport,
    resume: resumeOnMountRef.current,
    // Batch streaming updates: without a throttle every token triggers a full
    // message-tree render, which is the dominant client cost during a reply.
    experimental_throttle: 50,
    onFinish: () => {
      void utils.trustclaw.getHistory.invalidate();
      // Refresh the sidebar so a new session's auto-title + ordering update.
      void utils.trustclaw.getConversations.invalidate();
      // Drop the finished run's resume pointer from the cache so a
      // conversation switch doesn't try to resume a dead stream.
      void utils.trustclaw.getStreamingMessage.invalidate();
      // The agent may have changed any of these during the run.
      void utils.trustclaw.getCronJobs.invalidate();
      void utils.trustclaw.getMemories.invalidate();
      void utils.trustclaw.getBuckets.invalidate();
      void utils.trustclaw.getInstance.invalidate();
    },
    onError: (error) => {
      // Surface send failures (409 busy, 429 throttled, model errors) - the
      // optimistic user bubble otherwise vanishes silently on reload.
      showErrorToast(chatErrorToast(error));
      void utils.trustclaw.getHistory.invalidate();
      // Says whether a thread's run goes on without us, when only the
      // connection dropped. onFinish, which follows, asks for the chats.
      void utils.trustclaw.getThreads.invalidate();
    },
  });

  // Seed initial messages once on mount. Never pass `messages` as a controlled
  // prop to useChat - it resets internal state on every render, which causes a
  // scroll loop when combined with Virtuoso's followOutput during streaming.
  useEffect(() => {
    if (seededRef.current) return;
    seededRef.current = true;
    if (initialMessages.length > 0) {
      chat.setMessages(initialMessages);
    }
    setIsSeeded(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- seed once on mount only
  }, []);

  // A run that has just started shows on its agent right away.
  const isStreaming = chat.status === "streaming";
  useEffect(() => {
    if (!isStreaming) return;
    unsentRef.current = "";
    void utils.trustclaw.getConversations.invalidate();
  }, [isStreaming, utils]);

  const sendMessageRef = useRef(chat.sendMessage);
  sendMessageRef.current = chat.sendMessage;

  const sendMessage = useCallback((text: string, files?: ChatFilePart[]) => {
    unsentRef.current = text;
    void sendMessageRef.current(
      files && files.length > 0 ? { text, files } : { text },
    );
  }, []);

  const regenerateRef = useRef(chat.regenerate);
  regenerateRef.current = chat.regenerate;
  const clearErrorRef = useRef(chat.clearError);
  clearErrorRef.current = chat.clearError;

  // Re-run the last user turn. The server sees trigger:"regenerate-message"
  // and replaces the old reply instead of stacking a duplicate turn.
  const regenerate = useCallback(() => {
    clearErrorRef.current();
    void regenerateRef.current();
  }, []);

  const clearError = useCallback(() => clearErrorRef.current(), []);

  const stopRef = useRef(chat.stop);
  stopRef.current = chat.stop;

  const [isStopping, setIsStopping] = useState(false);
  const stableStop = useCallback(() => {
    setIsStopping(true);
    // Stop the local stream view AND the server-side background run (runs
    // keep executing after a disconnect by design, so stopping requires an
    // explicit server call).
    void stopRef.current();
    void fetch("/api/chat/stop", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ conversationId }),
    })
      .catch(() => undefined)
      .finally(() => {
        setIsStopping(false);
        // The stop route answers once the run has wound down. Without this
        // refetch the cached run flag keeps the thinking indicator and stop
        // button up (and Send disabled) as if nothing stopped.
        void utils.trustclaw.getConversations.invalidate();
        void utils.trustclaw.getStreamingMessage.invalidate();
        void utils.trustclaw.getHistory.invalidate();
      });
  }, [conversationId, utils]);

  // Add to the task that is running (see /api/chat/steer). Resolves with
  // the stored message's id, or null when no run took it (none is in flight,
  // or the request failed), in which case the caller sends it normally.
  const steer = useCallback(
    async (text: string): Promise<string | null> => {
      try {
        const response = await fetch("/api/chat/steer", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ conversationId, text }),
        });
        if (response.status === 401) {
          returnToDraft(conversationId, text);
          leaveForLogin();
        }
        if (!response.ok) return null;
        const body = steerResponse.safeParse(await response.json());
        return body.success && body.data.accepted
          ? (body.data.id ?? null)
          : null;
      } catch {
        return null;
      }
    },
    [conversationId],
  );

  return {
    sendMessage,
    steer,
    stop: stableStop,
    regenerate,
    // Return initialMessages until seeded to avoid flash of empty state
    messages: isSeeded ? chat.messages : initialMessages,
    status: chat.status,
    isStopping,
    error: chat.error,
    clearError,
    setMessages: chat.setMessages,
  };
}
