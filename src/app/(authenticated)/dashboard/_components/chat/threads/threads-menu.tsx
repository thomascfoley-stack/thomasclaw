"use client";

import { useState } from "react";
import { MessagesSquare, Plus } from "lucide-react";
import dayjs from "~/lib/dayjs";
import { trpc } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/ui/popover";
import { Spinner } from "~/components/ui/spinner";
import { cn } from "~/lib/utils";
import { useThreadStore } from "./thread-store";
import { useStartThread } from "./use-start-thread";

interface ThreadsMenuProps {
  conversationId: string;
}

// In the composer's context row: every thread of this chat, and a new one.
export function ThreadsMenu({ conversationId }: ThreadsMenuProps) {
  const [open, setOpen] = useState(false);
  const { data, isLoading, error, refetch } =
    trpc.trustclaw.getThreads.useQuery({ conversationId });
  const current = useThreadStore((s) => s.open);
  const openThread = useThreadStore((s) => s.openThread);
  const { start, pending } = useStartThread(conversationId);
  const threads = data?.threads ?? [];

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="text-muted-foreground h-8 shrink-0 gap-1.5 px-2 text-xs"
        >
          <MessagesSquare className="size-3.5" />
          Threads
          {threads.length > 0 && (
            <span className="tabular-nums">{threads.length}</span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        side="top"
        className="w-[min(22rem,calc(100vw-1.5rem))] p-0"
      >
        <div className="border-border flex items-center justify-between border-b py-1.5 pr-1.5 pl-3">
          <p className="text-sm font-medium">Threads</p>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 gap-1 px-2 text-xs"
            disabled={pending}
            onClick={async () => {
              await start();
              setOpen(false);
            }}
          >
            {pending ? <Spinner /> : <Plus className="size-3.5" />}
            New thread
          </Button>
        </div>
        {error ? (
          <div className="px-3 py-4 text-sm">
            <p className="text-muted-foreground">Couldn&apos;t load threads.</p>
            <button
              type="button"
              onClick={() => void refetch()}
              className="text-primary mt-1 text-xs hover:underline"
            >
              Try again
            </button>
          </div>
        ) : isLoading ? (
          <div className="text-muted-foreground flex items-center gap-2 px-3 py-4 text-xs">
            <Spinner className="size-3.5" /> Loading…
          </div>
        ) : threads.length === 0 ? (
          <p className="text-muted-foreground px-3 py-5 text-sm">
            No threads yet. Start one to keep a topic in its own place, or
            reply in a thread under any message.
          </p>
        ) : (
          <ul className="max-h-72 overflow-y-auto p-1">
            {threads.map((thread) => {
              const active = current?.threadId === thread.id;
              return (
                <li key={thread.id}>
                  <button
                    type="button"
                    onClick={() => {
                      openThread({
                        parentId: conversationId,
                        threadId: thread.id,
                      });
                      setOpen(false);
                    }}
                    className={cn(
                      "focus-visible:ring-ring/50 duration-fast ease-out-quad flex w-full min-w-0 flex-col gap-0.5 rounded-md px-2 py-1.5 text-left transition-colors outline-none focus-visible:ring-2",
                      active ? "bg-accent" : "hover:bg-accent/60",
                    )}
                  >
                    <span className="flex items-baseline gap-2">
                      <span className="min-w-0 flex-1 truncate text-sm font-medium">
                        {thread.title}
                      </span>
                      <span className="text-muted-foreground shrink-0 text-xs">
                        {dayjs(thread.lastMessageAt).fromNow()}
                      </span>
                    </span>
                    <span className="text-muted-foreground truncate text-xs">
                      {thread.replies === 0
                        ? "No replies yet"
                        : thread.preview ||
                          `${thread.replies} ${thread.replies === 1 ? "reply" : "replies"}`}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}
