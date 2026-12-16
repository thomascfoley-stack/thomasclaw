"use client";

import Link from "next/link";
import { CalendarCheck, ClipboardList, Zap } from "lucide-react";
import type { RouterOutputs } from "~/clients/trpc";
import { trpc } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { Switch } from "~/components/ui/switch";
import {
  showSuccessToast,
  trpcToastOnError,
} from "~/components/core/toast-notifications";
import { formatCronDate } from "~/lib/cron-format";
import { useSetupNotices } from "../use-setup-notices";

type Team = NonNullable<RouterOutputs["trustclaw"]["getAgentTeam"]>;

function browserTimezone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}

interface TeamRitualsProps {
  team: Team;
  standupRunning: boolean;
  reviewRunning: boolean;
  onOpenRoom: (conversationId: string) => void;
}

// The two team rituals and their switches: the weekday standup and the
// Friday review.
export function TeamRituals({
  team,
  standupRunning,
  reviewRunning,
  onOpenRoom,
}: TeamRitualsProps) {
  const utils = trpc.useUtils();
  const refresh = () => {
    void utils.trustclaw.getAgentTeam.invalidate();
    void utils.trustclaw.getAgentReview.invalidate();
    void utils.trustclaw.getCronJobs.invalidate();
    void utils.trustclaw.getAutoRuns.invalidate();
  };
  const keyNotice = useSetupNotices().find((notice) => notice.id === "ai-key");
  const save = trpc.trustclaw.setAgentTeamSettings.useMutation({
    onError: trpcToastOnError,
    onSuccess: refresh,
  });
  const runNow = trpc.trustclaw.runCronJobNow.useMutation({
    onError: trpcToastOnError,
    onSuccess: refresh,
  });

  const rituals = [
    {
      key: "standup" as const,
      icon: CalendarCheck,
      title: "Morning standup",
      what: "Weekdays at 8:30: each agent says what it did, what it will do today and what it needs from you, in the Standup room. Uses your AI key.",
      job: team.standup,
      running: standupRunning,
      // The review still scores the week without a key; the standup can't run.
      needsKey: keyNotice,
      started: "The standup has started. It posts in the Standup room.",
    },
    {
      key: "review" as const,
      icon: ClipboardList,
      title: "Weekly review",
      what: "Fridays at 3 PM: a scorecard and short review for each agent, and its suggested changes to its instructions. Uses your AI key.",
      job: team.review,
      running: reviewRunning,
      needsKey: undefined,
      started: "The weekly review has started.",
    },
  ];

  return (
    <ul className="space-y-2">
      {rituals.map((ritual) => {
        const Icon = ritual.icon;
        return (
          <li key={ritual.key} className="border-border space-y-2 rounded-xl border p-3">
            <div className="flex items-start gap-3">
              <Icon className="text-muted-foreground mt-0.5 size-4 shrink-0" />
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="text-sm font-medium">{ritual.title}</p>
                <p className="text-muted-foreground text-xs">{ritual.what}</p>
                {ritual.job.enabled && ritual.job.nextRunAt && (
                  <p className="text-muted-foreground text-xs">
                    Next {formatCronDate(ritual.job.nextRunAt)}.
                  </p>
                )}
                {ritual.job.lastError && (
                  <p className="text-destructive text-xs break-words">
                    Last run failed: {ritual.job.lastError}
                  </p>
                )}
              </div>
              <Switch
                checked={ritual.job.enabled}
                disabled={save.isPending}
                aria-label={`${ritual.title} ${ritual.job.enabled ? "on" : "off"}`}
                onCheckedChange={(checked) =>
                  void save
                    .mutateAsync({ [ritual.key]: checked, timezone: browserTimezone() })
                    .catch(() => undefined)
                }
              />
            </div>
            <div className="flex flex-wrap gap-2 pl-7">
              {ritual.needsKey ? (
                <Button variant="outline" size="sm" asChild>
                  <Link href={ritual.needsKey.href}>
                    Add an AI key to run this
                  </Link>
                </Button>
              ) : ritual.job.jobId ? (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={runNow.isPending || ritual.running}
                  onClick={async () => {
                    if (!ritual.job.jobId) return;
                    await runNow.mutateAsync({ jobId: ritual.job.jobId });
                    showSuccessToast(ritual.started);
                  }}
                >
                  {runNow.isPending || ritual.running ? (
                    <Spinner />
                  ) : (
                    <Zap className="size-3.5" />
                  )}
                  {ritual.running ? "Running" : "Run now"}
                </Button>
              ) : null}
              {ritual.key === "standup" && team.roomId && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => team.roomId && onOpenRoom(team.roomId)}
                >
                  Open the Standup room
                </Button>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
