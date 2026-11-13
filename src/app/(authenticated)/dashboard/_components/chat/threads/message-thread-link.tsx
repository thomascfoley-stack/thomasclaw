"use client";

import { MessageSquare, MessageSquareReply } from "lucide-react";
import dayjs from "~/lib/dayjs";
import type { RouterOutputs } from "~/clients/trpc";
import { Spinner } from "~/components/ui/spinner";
import { cn } from "~/lib/utils";

type Thread = RouterOutputs["trustclaw"]["getThreads"]["threads"][number];

interface MessageThreadLinkProps {
  thread: Thread | undefined;
  active: boolean;
  pending: boolean;
  alignEnd: boolean;
  onOpen: () => void;
}

// Under a message: its thread, when it has one, or the offer to start one,
// which stays out of the way until the message is hovered or focused.
export function MessageThreadLink({
  thread,
  active,
  pending,
  alignEnd,
  onOpen,
}: MessageThreadLinkProps) {
  if (thread) {
    return (
      <div className={cn("mt-1.5 flex", alignEnd && "justify-end")}>
        <button
          type="button"
          onClick={onOpen}
          aria-pressed={active}
          className={cn(
            "border-border focus-visible:ring-ring/50 duration-fast ease-out-quad flex max-w-full min-w-0 items-center gap-2 rounded-md border px-2 py-1 text-xs transition-colors outline-none focus-visible:ring-2",
            active ? "bg-accent" : "hover:bg-accent/60",
          )}
        >
          <MessageSquare className="text-muted-foreground size-3.5 shrink-0" />
          <span className="shrink-0 font-medium">
            {thread.replies === 0
              ? "Thread"
              : `${thread.replies} ${thread.replies === 1 ? "reply" : "replies"}`}
          </span>
          {thread.preview && (
            <span className="text-muted-foreground min-w-0 truncate">
              {thread.preview}
            </span>
          )}
          <span className="text-muted-foreground shrink-0">
            {dayjs(thread.lastMessageAt).fromNow()}
          </span>
        </button>
      </div>
    );
  }

  return (
    <div className={cn("mt-1 flex", alignEnd && "justify-end")}>
      <button
        type="button"
        onClick={onOpen}
        disabled={pending}
        className="text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 duration-fast ease-out-quad flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-xs opacity-0 transition-[opacity,color] outline-none group-focus-within/msg:opacity-100 group-hover/msg:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 [@media(pointer:coarse)]:min-h-9 [@media(pointer:coarse)]:opacity-100"
      >
        {pending ? (
          <Spinner className="size-3.5" />
        ) : (
          <MessageSquareReply className="size-3.5" />
        )}
        Reply in thread
      </button>
    </div>
  );
}
