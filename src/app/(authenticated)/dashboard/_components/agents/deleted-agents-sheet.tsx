"use client";

import { useState } from "react";
import { ArchiveRestore, Trash2 } from "lucide-react";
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
import {
  showSuccessToast,
  trpcToastOnError,
} from "~/components/core/toast-notifications";
import { agentLabel } from "~/server/api/routers/trustclaw/agent/agent-identity";
import { AGENT_RESTORE_DAYS } from "~/server/api/routers/trustclaw/agent/agent-lifecycle";
import { AgentAvatar } from "./agent-avatar";

interface DeletedAgentsSheetProps {
  count: number;
  onRestored?: () => void;
}

// Agents deleted in the last 30 days, each with Restore.
export function DeletedAgentsSheet({ count, onRestored }: DeletedAgentsSheetProps) {
  const utils = trpc.useUtils();
  const [open, setOpen] = useState(false);
  const { data, isLoading, error, refetch } =
    trpc.trustclaw.getDeletedAgents.useQuery(undefined, { enabled: open });
  const restore = trpc.trustclaw.restoreAgent.useMutation({
    onError: trpcToastOnError,
    onSuccess: () => {
      void utils.trustclaw.getDeletedAgents.invalidate();
      void utils.trustclaw.getConversations.invalidate();
      void utils.trustclaw.getInstance.invalidate();
      void utils.trustclaw.getNeedsYou.invalidate();
      void utils.trustclaw.getAgentWork.invalidate();
      void utils.trustclaw.getCronJobs.invalidate();
    },
  });
  const agents = data?.agents ?? [];

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <button
          type="button"
          className="text-muted-foreground hover:bg-accent/60 focus-visible:ring-ring/50 flex min-h-11 w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-sm transition-colors outline-none focus-visible:ring-2"
        >
          <span className="flex size-[34px] shrink-0 items-center justify-center">
            <Trash2 className="size-4" />
          </span>
          <span className="min-w-0 flex-1 truncate">Deleted agents</span>
          <span className="text-xs tabular-nums">{count}</span>
        </button>
      </SheetTrigger>
      <SheetContent side="right" className="w-full gap-0 sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Deleted agents</SheetTitle>
          <SheetDescription>
            Restore one within {AGENT_RESTORE_DAYS} days of deleting it. After
            that it is gone for good, with its thread and jobs.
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
          ) : isLoading ? (
            <div className="space-y-3 py-2">
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
            </div>
          ) : agents.length === 0 ? (
            <p className="text-muted-foreground py-6 text-sm">
              No deleted agents.
            </p>
          ) : (
            <ul className="divide-border divide-y">
              {agents.map((agent) => {
                const restoring =
                  restore.isPending && restore.variables?.id === agent.id;
                return (
                  <li key={agent.id} className="flex items-center gap-3 py-3">
                    <AgentAvatar
                      color={agent.agentColor}
                      look={agent.agentShape}
                      seed={agent.id}
                      size={34}
                    />
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <p className="truncate text-sm font-medium">
                        {agentLabel(agent.title, agent.agentRole)}
                      </p>
                      <p className="text-muted-foreground text-xs">
                        Deleted {dayjs(agent.deletedAt).fromNow()}, gone for
                        good {dayjs(agent.purgeAt).format("MMM D")}
                      </p>
                      {agent.resumes > 0 && (
                        <p className="text-muted-foreground text-xs">
                          Restoring turns {agent.resumes} paused job
                          {agent.resumes === 1 ? "" : "s"} back on.
                        </p>
                      )}
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      className="min-h-11 shrink-0 sm:min-h-8"
                      disabled={restore.isPending}
                      onClick={async () => {
                        await restore.mutateAsync({ id: agent.id });
                        showSuccessToast(`${agent.title} is back`);
                        setOpen(false);
                        onRestored?.();
                      }}
                    >
                      {restoring ? (
                        <Spinner />
                      ) : (
                        <ArchiveRestore className="size-3.5" />
                      )}
                      Restore
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
