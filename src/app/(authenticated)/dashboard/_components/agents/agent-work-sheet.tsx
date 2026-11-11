"use client";

import { Briefcase, Check, HeartPulse, Zap } from "lucide-react";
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
import { formatCronDate, formatCronExpression } from "~/lib/cron-format";
import { isOpenHandoff } from "~/server/api/routers/trustclaw/agent/handoff/handoff-status";
import { ScheduleJobRow } from "../chat/assistant-message/schedule-job-row";
import { AgentActivity } from "./agent-activity";
import { AgentHandoffRow } from "./agent-handoff-row";
import { AgentProfileSection } from "./agent-profile-section";
import { AgentReviewSection } from "./agent-review-section";

const HANDOFF_POLL_MS = 5000;

interface AgentWorkSheetProps {
  conversationId: string;
  name: string;
  openFlags: number;
}

// One agent's work: its profile, its heartbeat, what it flagged for you, its
// jobs, the work it handed to other agents or took from them, and what it
// did lately.
export function AgentWorkSheet({
  conversationId,
  name,
  openFlags,
}: AgentWorkSheetProps) {
  const utils = trpc.useUtils();
  const { data, isLoading, error, refetch } =
    trpc.trustclaw.getAgentWork.useQuery(
      { conversationId },
      {
        // A handoff in flight changes on its own: keep its status live.
        refetchInterval: (query) =>
          query.state.data?.handoffs.some((handoff) =>
            isOpenHandoff(handoff.status),
          )
            ? HANDOFF_POLL_MS
            : false,
      },
    );
  const refresh = () => {
    void utils.trustclaw.getAgentWork.invalidate();
    void utils.trustclaw.getAgentActivity.invalidate();
    void utils.trustclaw.getConversations.invalidate();
    void utils.trustclaw.getNeedsYou.invalidate();
  };
  const resolve = trpc.trustclaw.resolveAgentFlag.useMutation({
    onError: trpcToastOnError,
    onSuccess: refresh,
  });
  const checkNow = trpc.trustclaw.runCronJobNow.useMutation({
    onError: trpcToastOnError,
    onSuccess: refresh,
  });
  const heartbeat = data?.heartbeat ?? null;

  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button variant="outline" size="sm" className="h-9 gap-1.5">
          <Briefcase className="size-3.5" />
          <span className="hidden sm:inline">Work</span>
          {openFlags > 0 && (
            <span className="bg-primary text-primary-foreground rounded-md px-1.5 text-xs tabular-nums">
              {openFlags}
            </span>
          )}
        </Button>
      </SheetTrigger>
      <SheetContent side="right" className="w-full gap-0 sm:max-w-md">
        <SheetHeader>
          <SheetTitle>{name}&apos;s work</SheetTitle>
          <SheetDescription>
            What it is for, its heartbeat, what it needs from you, its weekly
            review, the jobs it runs, the work it shares with your other
            agents, and what it did lately.
          </SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-4 pb-6">
          {error ? (
            <div className="text-sm">
              <p className="text-muted-foreground">Couldn&apos;t load this.</p>
              <button
                type="button"
                onClick={() => void refetch()}
                className="text-primary mt-1 hover:underline"
              >
                Try again
              </button>
            </div>
          ) : isLoading || !data ? (
            <div className="space-y-3">
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-24 w-full" />
            </div>
          ) : (
            <>
              <AgentProfileSection
                conversationId={conversationId}
                name={name}
              />
              <section className="border-border flex items-start gap-3 rounded-xl border p-3">
                <HeartPulse
                  className={
                    heartbeat?.enabled
                      ? "text-chart-2 mt-0.5 size-4 shrink-0"
                      : "text-muted-foreground mt-0.5 size-4 shrink-0"
                  }
                />
                <div className="min-w-0 flex-1 space-y-1 text-sm">
                  <p className="font-medium">
                    {heartbeat?.enabled ? "Heartbeat on" : "Heartbeat off"}
                  </p>
                  <p className="text-muted-foreground text-xs">
                    {heartbeat?.enabled
                      ? `${formatCronExpression(heartbeat.expression)} (${heartbeat.timezone.replaceAll("_", " ")}). Last check ${
                          heartbeat.lastRunAt
                            ? dayjs(heartbeat.lastRunAt).fromNow()
                            : "not yet"
                        }, next ${formatCronDate(heartbeat.nextRunAt)}.`
                      : "Turn it on in Setup and this agent checks its own work on a schedule you pick."}
                  </p>
                  {heartbeat?.lastError && (
                    <p className="text-destructive text-xs break-words">
                      Last check failed: {heartbeat.lastError}
                    </p>
                  )}
                </div>
                {heartbeat?.enabled && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={checkNow.isPending}
                    onClick={async () => {
                      await checkNow.mutateAsync({ jobId: heartbeat.jobId });
                      showSuccessToast(`${name} is checking now`);
                    }}
                  >
                    {checkNow.isPending ? (
                      <Spinner />
                    ) : (
                      <Zap className="size-3.5" />
                    )}
                    Check now
                  </Button>
                )}
              </section>

              <section className="space-y-1">
                <h3 className="text-muted-foreground text-xs font-medium">
                  Needs you
                </h3>
                {data.flags.length === 0 ? (
                  <p className="text-muted-foreground text-sm">
                    Nothing waiting on you.
                  </p>
                ) : (
                  <ul className="divide-border divide-y">
                    {data.flags.map((flag) => (
                      <li key={flag.id} className="space-y-1.5 py-2.5">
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
                            variant="ghost"
                            size="sm"
                            className="-ml-2"
                            disabled={resolve.isPending}
                            onClick={() =>
                              void resolve.mutateAsync({ id: flag.id })
                            }
                          >
                            <Check className="size-3.5" />
                            Done
                          </Button>
                          <span className="text-muted-foreground text-xs">
                            {dayjs(flag.createdAt).fromNow()}
                          </span>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <AgentReviewSection conversationId={conversationId} name={name} />

              <section className="space-y-1">
                <h3 className="text-muted-foreground text-xs font-medium">
                  Its jobs
                </h3>
                {data.jobs.length === 0 ? (
                  <p className="text-muted-foreground text-sm">
                    No jobs yet. Tell {name} what to do and when, for example
                    &quot;every weekday at 7, send me a briefing&quot;.
                  </p>
                ) : (
                  <div className="border-border divide-border divide-y rounded-xl border">
                    {data.jobs.map((job) => (
                      <ScheduleJobRow key={job.jobId} job={job} compact />
                    ))}
                  </div>
                )}
              </section>

              <section className="space-y-1">
                <h3 className="text-muted-foreground text-xs font-medium">
                  Handoffs
                </h3>
                {data.handoffs.length === 0 ? (
                  <p className="text-muted-foreground text-sm">
                    No handoffs yet. Ask {name} to hand a piece of work to
                    another agent, or another agent to hand work to {name}.
                  </p>
                ) : (
                  <ul className="divide-border divide-y">
                    {data.handoffs.map((handoff) => (
                      <AgentHandoffRow key={handoff.id} handoff={handoff} />
                    ))}
                  </ul>
                )}
              </section>

              <section className="space-y-1">
                <h3 className="text-muted-foreground text-xs font-medium">
                  Activity
                </h3>
                <AgentActivity conversationId={conversationId} />
              </section>
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
