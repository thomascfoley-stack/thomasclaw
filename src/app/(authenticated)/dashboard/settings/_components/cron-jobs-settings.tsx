"use client";

import { CronJobsSettingsSkeleton } from "./cron-jobs-settings.skeleton";
import { useState } from "react";
import {
  Calendar,
  ChevronDown,
  Clock,
  History,
  Play,
  Trash2,
} from "lucide-react";
import { EmptyState } from "~/components/core/empty-state";
import { trpc } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import { Switch } from "~/components/ui/switch";
import { AlertDialog } from "~/components/core/confirm-dialog";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import { Badge } from "~/components/ui/badge";
import {
  showSuccessToast,
  trpcToastOnError,
} from "~/components/core/toast-notifications";
import { ErrorDisplay } from "~/components/core/error-display";
import {
  formatCronDate,
  formatCronExpression,
  oneTimeOutcome,
} from "~/lib/cron-format";
import { describeSchedule } from "./schedule-label";
import { usePendingIds } from "./use-pending-ids";
import { CronRunHistory } from "./cron-run-history";
import { OnlyOnceButton } from "../../_components/only-once-button";
import { Spinner } from "~/components/ui/spinner";

// Mirrors AUTO_PAUSE_THRESHOLD in ~/server/cron/run-single-job (not imported:
// that module pulls the whole server runtime into the client bundle).
const AUTO_PAUSE_THRESHOLD = 3;

// describeSchedule hands back what it can't put in words, dates included.
function scheduleText(expression: string): string {
  const text = describeSchedule(expression);
  return text === expression ? formatCronExpression(expression) : text;
}

export function CronJobsSettings() {
  const utils = trpc.useUtils();
  const [expandedJobId, setExpandedJobId] = useState<string | null>(null);
  const [openPromptId, setOpenPromptId] = useState<string | null>(null);
  const toggling = usePendingIds();
  const deleting = usePendingIds();

  const {
    data,
    isLoading,
    error,
    refetch,
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
  } = trpc.trustclaw.getCronJobs.useInfiniteQuery(
    { limit: 20 },
    {
      getNextPageParam: (lastPage) => lastPage.nextCursor,
      // While any job is mid-run, poll so the Running badge clears and
      // nextRunAt refreshes when the run finishes.
      refetchInterval: (query) =>
        query.state.data?.pages.some((page) =>
          page.items.some((item) => item.lockedAt !== null),
        )
          ? 5000
          : false,
    },
  );

  const cronJobs = data?.pages.flatMap((page) => page.items) ?? [];
  const total = data?.pages[0]?.total ?? 0;
  const remaining = Math.max(total - cronJobs.length, 0);

  const toggleCronJob = trpc.trustclaw.toggleCronJob.useMutation({
    // Optimistic: flip the switch immediately, roll back if the write fails.
    // Without this the toggle only moves after invalidate+refetch, which
    // reads as broken on a slow connection.
    onMutate: async ({ jobId, enabled }) => {
      toggling.start(jobId);
      await utils.trustclaw.getCronJobs.cancel();
      const prev = utils.trustclaw.getCronJobs.getInfiniteData({ limit: 20 });
      utils.trustclaw.getCronJobs.setInfiniteData({ limit: 20 }, (old) =>
        old
          ? {
              ...old,
              pages: old.pages.map((page) => ({
                ...page,
                items: page.items.map((item) =>
                  item.id === jobId ? { ...item, enabled } : item,
                ),
              })),
            }
          : old,
      );
      return { prev };
    },
    onError: (error, _vars, ctx) => {
      if (ctx?.prev) {
        utils.trustclaw.getCronJobs.setInfiniteData({ limit: 20 }, ctx.prev);
      }
      trpcToastOnError(error);
    },
    onSuccess: (_data, vars) => {
      showSuccessToast(vars.enabled ? "Task turned on" : "Task paused");
    },
    onSettled: (_data, _error, vars) => {
      toggling.stop(vars.jobId);
      void utils.trustclaw.getCronJobs.invalidate();
      void utils.trustclaw.getAutoRuns.invalidate();
    },
  });

  const deleteCronJob = trpc.trustclaw.deleteCronJob.useMutation({
    onMutate: ({ jobId }) => deleting.start(jobId),
    onSuccess: () => {
      showSuccessToast("Scheduled task deleted");
      void utils.trustclaw.getCronJobs.invalidate();
      void utils.trustclaw.getAutoRuns.invalidate();
    },
    onError: trpcToastOnError,
    onSettled: (_data, _error, vars) => deleting.stop(vars.jobId),
  });

  const runCronJobNow = trpc.trustclaw.runCronJobNow.useMutation({
    onSuccess: (_data, vars) => {
      showSuccessToast("Run started");
      // Open the history panel so the new run is visible as it progresses.
      setExpandedJobId(vars.jobId);
      void utils.trustclaw.getCronJobs.invalidate();
      void utils.trustclaw.getCronRuns.invalidate({ jobId: vars.jobId });
    },
    onError: trpcToastOnError,
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Calendar className="h-4 w-4" />
          Scheduled tasks
        </CardTitle>
        <CardDescription>
          Things your agent does on its own, on a schedule. To add one, ask your
          agent in chat, for example &quot;every weekday at 8am, send me a
          summary of my inbox&quot;.
          {total > 0 && ` ${total} ${total === 1 ? "task" : "tasks"} so far.`}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <CronJobsSettingsSkeleton />
        ) : error ? (
          <ErrorDisplay
            message="Failed to load scheduled tasks"
            retryText="Try again"
            onRetry={() => void refetch()}
          />
        ) : cronJobs.length === 0 ? (
          <EmptyState
            icon={Calendar}
            title="No scheduled tasks"
            description="Ask your agent in chat to do something on a schedule and it shows up here."
          />
        ) : (
          // A plain list, not a virtualized one: the old 384px scroll box hid
          // every task past the first few (SDR 1, 3 and 4 had no visible Run
          // now), and the expanded run history fits better in normal flow.
          <div className="space-y-3">
            {cronJobs.map((job) => {
              const isRunning = job.lockedAt !== null;
              const isAutoPaused =
                !job.enabled && job.consecutiveFailures >= AUTO_PAUSE_THRESHOLD;
              const isStartingRun =
                runCronJobNow.isPending &&
                runCronJobNow.variables?.jobId === job.id;
              const isExpanded = expandedJobId === job.id;
              const promptOpen = openPromptId === job.id;
              const isToggling = toggling.ids.has(job.id);
              const isDeleting = deleting.ids.has(job.id);

              return (
                <div
                  key={job.id}
                  className="border-border flex flex-col gap-3 rounded-lg border p-4"
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0 flex-1 space-y-1">
                      <button
                        type="button"
                        className="focus-visible:ring-ring flex min-h-11 w-full items-start gap-2 rounded-md text-left outline-none focus-visible:ring-2 sm:min-h-0"
                        aria-expanded={promptOpen}
                        aria-label={
                          promptOpen ? "Collapse task" : "Show the full task"
                        }
                        onClick={() =>
                          setOpenPromptId(promptOpen ? null : job.id)
                        }
                      >
                        <span
                          className={`min-w-0 flex-1 text-sm font-medium break-words ${
                            promptOpen ? "whitespace-pre-wrap" : "line-clamp-2"
                          }`}
                        >
                          {job.prompt}
                        </span>
                        <ChevronDown
                          className={`text-muted-foreground mt-0.5 h-4 w-4 shrink-0 transition-transform ${
                            promptOpen ? "rotate-180" : ""
                          }`}
                          aria-hidden="true"
                        />
                      </button>
                      <div className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs">
                        <span className="flex items-center gap-1">
                          <Clock className="h-3 w-3" />
                          <span title={job.expression}>
                            {scheduleText(job.expression)} (
                            {job.timezone ?? "UTC"})
                          </span>
                        </span>
                        <OnlyOnceButton
                          jobId={job.id}
                          expression={job.expression}
                          disabled={isRunning || isStartingRun || isDeleting}
                        />
                        {job.nextRunAt && (
                          <span>
                            Next: {formatCronDate(job.nextRunAt)} your time
                          </span>
                        )}
                        {isRunning && (
                          <Badge variant="secondary" className="gap-1">
                            <Spinner size="sm" />
                            Running
                          </Badge>
                        )}
                        {isAutoPaused ? (
                          <Badge variant="destructive">
                            Paused after {job.consecutiveFailures} failures
                          </Badge>
                        ) : job.over ? (
                          !isRunning && (
                            <Badge
                              variant={
                                job.lastError ? "destructive" : "secondary"
                              }
                            >
                              {oneTimeOutcome(job)}
                            </Badge>
                          )
                        ) : !job.enabled ? (
                          <Badge variant="secondary">Paused</Badge>
                        ) : job.lastError ? (
                          <Badge variant="destructive">
                            Failing ({job.consecutiveFailures})
                          </Badge>
                        ) : null}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 self-end sm:gap-2 sm:self-center">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-11 w-11 sm:h-8 sm:w-8"
                        aria-label="Run now"
                        title="Run now"
                        disabled={isRunning || isStartingRun}
                        onClick={() =>
                          void runCronJobNow.mutateAsync({ jobId: job.id })
                        }
                      >
                        {isStartingRun ? (
                          <Spinner />
                        ) : (
                          <Play className="h-4 w-4" />
                        )}
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={
                          isExpanded ? "Hide run history" : "Show run history"
                        }
                        title="Run history"
                        aria-expanded={isExpanded}
                        className={`h-11 w-11 sm:h-8 sm:w-8 ${isExpanded ? "bg-accent" : ""}`}
                        onClick={() =>
                          setExpandedJobId(isExpanded ? null : job.id)
                        }
                      >
                        <History className="h-4 w-4" />
                      </Button>
                      <Switch
                        checked={job.enabled}
                        disabled={isToggling || isDeleting || job.over}
                        className="mx-2 sm:mx-0"
                        aria-label={job.enabled ? "Pause task" : "Turn task on"}
                        onCheckedChange={(checked) =>
                          void toggleCronJob.mutateAsync({
                            jobId: job.id,
                            enabled: checked,
                          })
                        }
                      />
                      <AlertDialog
                        trigger={
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label="Delete scheduled task"
                            className="text-destructive hover:text-destructive h-11 w-11 sm:h-8 sm:w-8"
                            disabled={isDeleting}
                          >
                            {isDeleting ? (
                              <Spinner />
                            ) : (
                              <Trash2 className="h-4 w-4" />
                            )}
                          </Button>
                        }
                        title="Delete this scheduled task?"
                        description={`"${job.prompt.length > 140 ? `${job.prompt.slice(0, 140)}…` : job.prompt}" stops running and its run history is removed. This can't be undone.`}
                        confirmLabel="Delete task"
                        onConfirm={async () => {
                          await deleteCronJob.mutateAsync({ jobId: job.id });
                        }}
                        isPending={isDeleting}
                      />
                    </div>
                  </div>
                  {isExpanded && (
                    <div className="border-border border-t pt-3">
                      <CronRunHistory jobId={job.id} />
                    </div>
                  )}
                </div>
              );
            })}
            {hasNextPage && (
              <div className="flex justify-center pt-1">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void fetchNextPage()}
                  disabled={isFetchingNextPage}
                >
                  {isFetchingNextPage ? (
                    <>
                      <Spinner className="mr-2" />
                      Loading…
                    </>
                  ) : (
                    `Load more (${remaining} more)`
                  )}
                </Button>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
