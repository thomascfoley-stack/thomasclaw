"use client";

import { X } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { ErrorBoundary } from "~/components/core/error-boundary";
import { Button } from "~/components/ui/button";
import { TrustClawChat } from "../trustclaw-chat";

interface ThreadPanelProps {
  parentId: string;
  threadId: string;
  onClose: () => void;
}

// A thread beside its chat: the message it replies to, then its own
// conversation with its own composer.
export function ThreadPanel({ parentId, threadId, onClose }: ThreadPanelProps) {
  const { data } = trpc.trustclaw.getThreads.useQuery({
    conversationId: parentId,
  });
  const thread = data?.threads.find((t) => t.id === threadId);

  return (
    <div className="bg-background flex h-full min-h-0 flex-col">
      <div className="border-border flex items-center gap-2 border-b py-2 pr-2 pl-4">
        <div className="min-w-0 flex-1">
          <p className="text-muted-foreground text-xs">Thread</p>
          <p className="truncate text-sm font-medium">
            {thread?.title ?? "Thread"}
          </p>
        </div>
        <Button
          variant="ghost"
          size="icon"
          className="size-8 shrink-0"
          aria-label="Close thread"
          onClick={onClose}
        >
          <X className="size-4" />
        </Button>
      </div>
      {thread?.rootPreview && (
        <div className="border-border border-b px-4 py-3">
          <p className="text-muted-foreground text-xs">
            {thread.rootRole === "user" ? "You said" : "In reply to"}
          </p>
          <p className="border-border mt-1 line-clamp-4 border-l-2 pl-3 text-sm break-words">
            {thread.rootPreview}
          </p>
        </div>
      )}
      <div className="min-h-0 flex-1">
        <ErrorBoundary>
          <TrustClawChat
            key={threadId}
            conversationId={threadId}
            threadParentId={parentId}
          />
        </ErrorBoundary>
      </div>
    </div>
  );
}
