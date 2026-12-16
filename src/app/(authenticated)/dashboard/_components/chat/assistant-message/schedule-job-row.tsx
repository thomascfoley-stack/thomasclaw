"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Pause, Play, Trash2, Undo2, Zap } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import {
  showSuccessToast,
  trpcToastOnError,
} from "~/components/core/toast-notifications";
import {
  formatCronDate,
  formatCronExpression,
  oneTimeOutcome,
} from "~/lib/cron-format";
import { cn } from "~/lib/utils";
import { useRunEnd } from "../../agents/use-run-end";
import { OnlyOnceButton } from "../../only-once-button";
import type { ScheduleCardJob } from "../../tool-results/schedule/schema";

interface ScheduleJobRowProps {
  job: ScheduleCardJob;
  // In a list of many jobs: icon-only actions beside the title.
  compact?: boolean;
}

function browserTimezone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone ?? null;
  } catch {
    return null;
  }
}

export function ScheduleJobRow({ job, compact = false }: ScheduleJobRowProps) {
  const utils = trpc.useUtils();
  const [restoredId, setRestoredId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const knownId = restoredId ?? job.jobId;

  const jobs = trpc.trustclaw.getCronJobs.useQuery(
    { limit: 100 },
    {
      // A run started from the card ends on the server; poll until it does.
      refetchInterval: (query) =>
        query.state.data?.items.some((item) => item.lockedAt !== null)
          ? 4000
          : false,
    },
  );
  // A restored task gets a new id, and that id is lost on reload: fall back
  // to the task with the same schedule and prompt, so the card never offers
  // to restore something that already exists.
  const live =
    jobs.data?.items.find((item) => item.id === knownId) ??
    jobs.data?.items.find(
      (item) =>
        item.expression === job.expression && item.prompt === job.prompt,
    );
  const jobId = live?.id ?? knownId;
  const loaded = jobs.data !== undefined;
  const beyondPage = loaded && !live && jobs.data.nextCursor !== undefined;
  const gone = loaded && !live && !beyondPage;

  // Its reply, its activity and anything it flagged show up without a reload.
  useRunEnd(live?.lastRunAt, () => {
    void utils.trustclaw.getHistory.invalidate();
    void utils.trustclaw.getConversations.invalidate();
    void utils.trustclaw.getNeedsYou.invalidate();
    void utils.trustclaw.getAgentWork.invalidate();
    void utils.trustclaw.getAgentActivity.invalidate();
  });

  const refresh = () => void utils.trustclaw.getCronJobs.invalidate();
  const toggle = trpc.trustclaw.toggleCronJob.useMutation({
    onError: trpcToastOnError,
    onSuccess: refresh,
  });
  const remove = trpc.trustclaw.deleteCronJob.useMutation({
    onError: trpcToastOnError,
    onSuccess: refresh,
  });
  const restore = trpc.trustclaw.createCronJob.useMutation({
    onError: trpcToastOnError,
    onSuccess: (created) => {
      setRestoredId(created.id);
      refresh();
    },
  });
  const runNow = trpc.trustclaw.runCronJobNow.useMutation({
    onError: trpcToastOnError,
    onSuccess: refresh,
  });

  const busy =
    toggle.isPending ||
    remove.isPending ||
    restore.isPending ||
    runNow.isPending;
  const expression = live?.expression ?? job.expression;
  const prompt = live?.prompt ?? job.prompt;
  const jobTimezone = live?.timezone ?? job.timezone;
  // Only worth showing when it isn't the zone the reader is in.
  const [timezone, setTimezone] = useState<string | undefined>();
  useEffect(() => {
    setTimezone(jobTimezone === browserTimezone() ? undefined : jobTimezone);
  }, [jobTimezone]);

  const status = gone
    ? "Deleted"
    : !live
      ? null
      : live.lockedAt
        ? "Running now"
        : live.over
          ? oneTimeOutcome(live)
          : !live.enabled
            ? "Paused"
            : `Next run ${formatCronDate(live.nextRunAt)}`;

  const actions = (
    <div
      className={cn(
        "flex items-center",
        compact ? "shrink-0 gap-0.5" : "flex-wrap gap-2",
      )}
    >
      {gone ? (
        <Button
          aria-label="Restore this task"
          title="Restore this task"
          variant={compact ? "ghost" : "outline"}
          size={compact ? "icon" : "sm"}
          disabled={busy}
          onClick={async () => {
            await restore.mutateAsync({
              expression: job.expression,
              prompt: job.prompt,
              timezone: job.timezone,
            });
            showSuccessToast("Scheduled task restored");
          }}
        >
          {restore.isPending ? <Spinner /> : <Undo2 className="size-3.5" />}
          {!compact && "Restore"}
        </Button>
      ) : live ? (
        <>
          {!live.over && (
            <Button
              aria-label={live.enabled ? "Pause this task" : "Resume this task"}
              title={live.enabled ? "Pause" : "Resume"}
              variant={compact ? "ghost" : "outline"}
              size={compact ? "icon" : "sm"}
              disabled={busy}
              onClick={() =>
                void toggle.mutateAsync({ jobId, enabled: !live.enabled })
              }
            >
              {toggle.isPending ? (
                <Spinner />
              ) : live.enabled ? (
                <Pause className="size-3.5" />
              ) : (
                <Play className="size-3.5" />
              )}
              {!compact && (live.enabled ? "Pause" : "Resume")}
            </Button>
          )}
          <Button
            aria-label="Run now"
            title="Run now"
            variant={compact ? "ghost" : "outline"}
            size={compact ? "icon" : "sm"}
            disabled={busy || live.lockedAt !== null}
            onClick={async () => {
              await runNow.mutateAsync({ jobId });
              showSuccessToast("Running it now");
            }}
          >
            {runNow.isPending ? <Spinner /> : <Zap className="size-3.5" />}
            {!compact && "Run now"}
          </Button>
          <Button
            aria-label="Delete this task"
            title="Delete this task"
            variant="ghost"
            size={compact ? "icon" : "sm"}
            disabled={busy}
            className="text-muted-foreground hover:text-destructive"
            onClick={() => void remove.mutateAsync({ jobId })}
          >
            {remove.isPending ? <Spinner /> : <Trash2 className="size-3.5" />}
            {!compact && "Delete"}
          </Button>
        </>
      ) : beyondPage ? (
        <Button variant="outline" size="sm" asChild>
          <Link href="/dashboard/settings?tab=schedules#scheduled-tasks">
            Manage in Settings
          </Link>
        </Button>
      ) : (
        <Spinner className="text-muted-foreground" />
      )}
    </div>
  );

  return (
    <div className="space-y-1.5 px-3 py-2.5">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span
            className={cn(
              "text-sm font-medium",
              gone && "text-muted-foreground line-through",
            )}
          >
            {formatCronExpression(expression)}
          </span>
          {live && (
            <OnlyOnceButton
              jobId={live.id}
              expression={live.expression}
              disabled={busy || live.lockedAt !== null}
            />
          )}
          {timezone && (
            <span className="text-muted-foreground text-xs">{timezone}</span>
          )}
          {status && (
            <span
              className={cn(
                "text-xs",
                live?.enabled || live?.over
                  ? "text-muted-foreground"
                  : "text-chart-4",
                gone && "text-destructive",
              )}
            >
              {status}
            </span>
          )}
        </div>
        {compact && actions}
      </div>
      <button
        type="button"
        onClick={() => setExpanded((open) => !open)}
        aria-expanded={expanded}
        className={cn(
          "text-muted-foreground hover:text-foreground block w-full text-left text-sm break-words whitespace-pre-wrap transition-colors",
          !expanded && "line-clamp-2",
        )}
      >
        {prompt}
      </button>
      {live?.lastError && (
        <p className="text-destructive line-clamp-2 text-xs">
          Last run failed: {live.lastError}
        </p>
      )}
      {!compact && actions}
    </div>
  );
}
