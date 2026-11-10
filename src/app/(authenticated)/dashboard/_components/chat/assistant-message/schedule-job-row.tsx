"use client";

import { useState } from "react";
import Link from "next/link";
import { Pause, Play, Trash2, Undo2, Zap } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import {
  showSuccessToast,
  trpcToastOnError,
} from "~/components/core/toast-notifications";
import { formatCronDate, formatCronExpression } from "~/lib/cron-format";
import { cn } from "~/lib/utils";
import type { ScheduleCardJob } from "../../tool-results/schedule/schema";

interface ScheduleJobRowProps {
  job: ScheduleCardJob;
}

export function ScheduleJobRow({ job }: ScheduleJobRowProps) {
  const utils = trpc.useUtils();
  const [restoredId, setRestoredId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const jobId = restoredId ?? job.jobId;

  const jobs = trpc.trustclaw.getCronJobs.useQuery({ limit: 100 });
  const live = jobs.data?.items.find((item) => item.id === jobId);
  const loaded = jobs.data !== undefined;
  const beyondPage = loaded && !live && jobs.data.nextCursor !== undefined;
  const gone = loaded && !live && !beyondPage;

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
  const timezone = live?.timezone ?? job.timezone;

  const status = gone
    ? "Deleted"
    : !live
      ? null
      : !live.enabled
        ? "Paused"
        : live.lockedAt
          ? "Running now"
          : `Next run ${formatCronDate(live.nextRunAt)}`;

  return (
    <div className="space-y-2 px-3 py-3">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span
          className={cn(
            "text-sm font-medium",
            gone && "text-muted-foreground line-through",
          )}
        >
          {formatCronExpression(expression)}
        </span>
        {timezone && (
          <span className="text-muted-foreground text-xs">{timezone}</span>
        )}
        {status && (
          <span
            className={cn(
              "text-xs",
              live?.enabled ? "text-muted-foreground" : "text-chart-4",
              gone && "text-destructive",
            )}
          >
            {status}
          </span>
        )}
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
      <div className="flex flex-wrap items-center gap-2">
        {gone ? (
          <Button
            variant="outline"
            size="sm"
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
            Restore
          </Button>
        ) : live ? (
          <>
            <Button
              variant="outline"
              size="sm"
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
              {live.enabled ? "Pause" : "Resume"}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={busy || live.lockedAt !== null}
              onClick={async () => {
                await runNow.mutateAsync({ jobId });
                showSuccessToast("Running it now");
              }}
            >
              {runNow.isPending ? <Spinner /> : <Zap className="size-3.5" />}
              Run now
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              className="text-muted-foreground hover:text-destructive"
              onClick={() => void remove.mutateAsync({ jobId })}
            >
              {remove.isPending ? <Spinner /> : <Trash2 className="size-3.5" />}
              Delete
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
    </div>
  );
}
