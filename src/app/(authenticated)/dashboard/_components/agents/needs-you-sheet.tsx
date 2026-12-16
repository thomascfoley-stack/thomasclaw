"use client";

import { useState } from "react";
import { Bell, Check } from "lucide-react";
import dayjs from "~/lib/dayjs";
import { trpc } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "~/components/ui/sheet";
import { Skeleton } from "~/components/ui/skeleton";
import { Spinner } from "~/components/ui/spinner";
import { trpcToastOnError } from "~/components/core/toast-notifications";
import { cn } from "~/lib/utils";
import { agentLabel } from "~/server/api/routers/trustclaw/agent/agent-identity";
import { AgentAvatar } from "./agent-avatar";

interface NeedsYouSheetProps {
  count: number;
  onOpenAgent: (conversationId: string) => void;
}

// The one place agents reach the user: everything they have flagged.
export function NeedsYouSheet({ count, onOpenAgent }: NeedsYouSheetProps) {
  const utils = trpc.useUtils();
  const [open, setOpen] = useState(false);
  const { data, isLoading, isFetching, error, refetch } =
    trpc.trustclaw.getNeedsYou.useQuery(undefined, { refetchInterval: 60_000 });
  const resolve = trpc.trustclaw.resolveAgentFlag.useMutation({
    onError: trpcToastOnError,
    onSuccess: () => {
      void utils.trustclaw.getNeedsYou.invalidate();
      void utils.trustclaw.getConversations.invalidate();
      void utils.trustclaw.getAgentWork.invalidate();
    },
  });
  const flags = data?.flags ?? [];

  return (
    // The count comes with the chat list, which is newer than this list when an
    // agent has just raised something.
    <Sheet
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) void refetch();
      }}
    >
      <SheetTrigger asChild>
        <button
          type="button"
          className={cn(
            "focus-visible:ring-ring/50 flex min-h-11 w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-sm font-medium transition-colors outline-none focus-visible:ring-2",
            count > 0
              ? "bg-chart-4/15 text-foreground hover:bg-chart-4/20"
              : "text-muted-foreground hover:bg-accent/60",
          )}
        >
          <Bell className="size-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">Needs you</span>
          {count > 0 && (
            <span className="bg-background rounded-md px-1.5 py-0.5 text-xs tabular-nums">
              {count}
            </span>
          )}
        </button>
      </SheetTrigger>
      <SheetContent side="right" className="w-full gap-0 sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Needs you</SheetTitle>
          <SheetDescription>
            What your agents found that only you can decide.
          </SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
          {error ? (
            <div className="py-4 text-sm">
              <p className="text-muted-foreground">Couldn&apos;t load this.</p>
              <button
                type="button"
                onClick={() => void refetch()}
                className="text-primary mt-1 hover:underline"
              >
                Try again
              </button>
            </div>
          ) : isLoading || (isFetching && count > 0 && flags.length === 0) ? (
            <div className="space-y-3 py-2">
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
            </div>
          ) : flags.length === 0 ? (
            <p className="text-muted-foreground py-6 text-sm">
              Nothing is waiting on you. Your agents will put things here when
              they need a decision.
            </p>
          ) : (
            <ul className="divide-border divide-y">
              {flags.map((flag) => (
                <li key={flag.id} className="space-y-2 py-3">
                  <div className="flex items-center gap-2">
                    <AgentAvatar
                      color={flag.conversation.agentColor}
                      look={flag.conversation.agentShape}
                      seed={flag.conversation.id}
                      size={22}
                    />
                    <span className="text-muted-foreground min-w-0 flex-1 truncate text-xs">
                      {agentLabel(
                        flag.conversation.title,
                        flag.conversation.agentRole,
                      )}{" "}
                      · {dayjs(flag.createdAt).fromNow()}
                    </span>
                  </div>
                  <p className="text-sm font-medium break-words">
                    {flag.title}
                  </p>
                  {flag.detail && (
                    <p className="text-muted-foreground text-sm break-words whitespace-pre-wrap">
                      {flag.detail}
                    </p>
                  )}
                  <div className="flex items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setOpen(false);
                        onOpenAgent(flag.conversation.id);
                      }}
                    >
                      Open agent
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={resolve.isPending}
                      onClick={() => void resolve.mutateAsync({ id: flag.id })}
                    >
                      {resolve.isPending ? (
                        <Spinner />
                      ) : (
                        <Check className="size-3.5" />
                      )}
                      Done
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
