"use client";

import { ChevronDown, Play } from "lucide-react";
import type { RouterOutputs } from "~/clients/trpc";
import { trpc } from "~/clients/trpc";
import {
  showSuccessToast,
  trpcToastOnError,
} from "~/components/core/toast-notifications";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "~/components/ui/collapsible";
import { Progress } from "~/components/ui/progress";
import { Spinner } from "~/components/ui/spinner";
import { Switch } from "~/components/ui/switch";
import { LaneSettingsSheet } from "./lane-settings-sheet";
import { LiveRunDialog } from "./live-run-dialog";
import { RunStatusBadge } from "./run-status-badge";
import {
  blockedText,
  pausedText,
  shortId,
  stamp,
  tokens,
  when,
} from "./sdr-format";

type Overview = RouterOutputs["sdr"]["getOverview"];
type Lane = Overview["lanes"][number];

function rampNote(
  lane: Lane,
  ramp: Overview["settings"]["emailRamp"],
  ptDate: string,
): string | null {
  if (lane.lane !== "email_outbound" || lane.effective.perDay !== null)
    return null;
  const next = ramp.find((step) => step.from > ptDate);
  return next ? `ramps to ${next.cap} on ${next.from}` : null;
}

export function LaneCard({
  lane,
  overview,
}: {
  lane: Lane;
  overview: Overview;
}) {
  const utils = trpc.useUtils();
  const setPaused = trpc.sdr.setPaused.useMutation({
    onError: trpcToastOnError,
    onSuccess: () => void utils.sdr.getOverview.invalidate(),
  });
  const runNow = trpc.sdr.runLaneNow.useMutation({
    onError: trpcToastOnError,
    onSuccess: () => {
      showSuccessToast("Dry run started. Its report appears under Runs.");
      void utils.sdr.getOverview.invalidate();
      void utils.sdr.getRuns.invalidate();
    },
  });
  const pct =
    lane.capToday && lane.capToday > 0
      ? Math.min(100, Math.round((lane.enrolledToday / lane.capToday) * 100))
      : 0;
  const needsLinear = lane.linearOps.length > 0;
  const keysMissing =
    !overview.configured.monacoKey ||
    (needsLinear && !overview.configured.linearKey);
  const keysHint = !overview.configured.monacoKey
    ? "Add the Monaco key under Settings first."
    : needsLinear && !overview.configured.linearKey
      ? "Add the Linear key under Settings first."
      : null;
  const on = !lane.paused;
  const ramp = rampNote(lane, overview.settings.emailRamp, overview.ptDate);

  return (
    <Card className="gap-4">
      <CardHeader className="flex flex-row items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <CardTitle className="text-base">
            <span className="text-muted-foreground font-normal">
              {lane.label} ·{" "}
            </span>
            {lane.title}
          </CardTitle>
          <CardDescription>{lane.scheduleLabel}</CardDescription>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {setPaused.isPending ? <Spinner /> : null}
          <Switch
            aria-label={`${lane.title} scheduled runs`}
            checked={on}
            disabled={setPaused.isPending}
            onCheckedChange={(enabled) =>
              void setPaused
                .mutateAsync({ lane: lane.lane, paused: !enabled })
                .catch(() => undefined)
            }
          />
        </div>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <div className="flex flex-wrap gap-2">
          {lane.paused ? (
            <Badge
              variant={
                lane.pausedReason === "auto_failures"
                  ? "destructive"
                  : "outline"
              }
            >
              {pausedText(lane.pausedReason, lane.effective.autoPauseAfter)}
            </Badge>
          ) : overview.paused ? (
            <Badge variant="outline">On, waiting for scheduled runs</Badge>
          ) : (
            <Badge>On</Badge>
          )}
          {lane.running ? <Badge variant="secondary">Running now</Badge> : null}
          {lane.consecutiveFailures > 0 && !lane.paused ? (
            <Badge variant="destructive">
              {lane.consecutiveFailures} failed in a row
            </Badge>
          ) : null}
          {lane.campaign ? (
            <Badge variant="secondary" title={lane.campaign.id}>
              {lane.campaign.name ?? `Campaign ${shortId(lane.campaign.id)}`}
            </Badge>
          ) : null}
        </div>

        {lane.capToday !== null ? (
          <div className="space-y-1">
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">Enrolled today</span>
              <span className="tabular-nums">
                {lane.enrolledToday} of {lane.capToday}
                <span className="text-muted-foreground">
                  {" "}
                  · {lane.effective.perRun} a run
                </span>
              </span>
            </div>
            <Progress value={pct} aria-label="Today against the cap" />
            {ramp ? (
              <p className="text-muted-foreground text-xs">Cap {ramp}.</p>
            ) : null}
          </div>
        ) : null}

        <dl className="text-muted-foreground grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          <dt>Last run</dt>
          <dd className="text-foreground min-w-0">
            {lane.lastRun ? (
              <span className="inline-flex flex-wrap items-center gap-1.5">
                <RunStatusBadge
                  status={lane.lastRun.status}
                  mode={lane.lastRun.mode}
                />
                <span>{when(lane.lastRun.startedAt)}</span>
                {lane.lastRun.status === "blocked" ? (
                  <span className="text-muted-foreground">
                    · {blockedText(lane.lastRun.blockedReason)}
                  </span>
                ) : null}
              </span>
            ) : (
              <span className="text-muted-foreground">never</span>
            )}
          </dd>
          <dt>Next fire</dt>
          <dd className="text-foreground">
            {on && !overview.paused
              ? lane.nextFireAt
                ? stamp(lane.nextFireAt)
                : "none"
              : lane.nextFireAt
                ? `${stamp(lane.nextFireAt)}, once on`
                : "none"}
          </dd>
          <dt>Budget</dt>
          <dd className="text-foreground">
            {tokens(lane.tokenBudget)} tokens a run
          </dd>
        </dl>

        <Collapsible>
          <CollapsibleTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="text-muted-foreground -ml-2 h-8"
            >
              Fixed tools
              <ChevronDown className="size-4" />
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent className="space-y-1 pt-1 text-xs">
            <p className="text-muted-foreground">
              Monaco: {lane.monacoTools.join(", ")}
            </p>
            <p className="text-muted-foreground">
              Linear:{" "}
              {lane.linearOps.length > 0 ? lane.linearOps.join(", ") : "none"}
            </p>
          </CollapsibleContent>
        </Collapsible>
      </CardContent>
      <CardFooter className="flex flex-wrap gap-2">
        <Button
          className="min-h-11 sm:min-h-9"
          disabled={runNow.isPending || lane.running || keysMissing}
          title={keysHint ?? "Reads everything, writes nothing"}
          onClick={() =>
            void runNow
              .mutateAsync({ lane: lane.lane, mode: "dry_run" })
              .catch(() => undefined)
          }
        >
          {runNow.isPending ? <Spinner /> : <Play className="size-4" />}
          Dry run
        </Button>
        <LiveRunDialog
          lane={lane}
          disabled={runNow.isPending || lane.running || keysMissing}
          hint={keysHint}
        />
        <LaneSettingsSheet lane={lane} overview={overview} />
      </CardFooter>
    </Card>
  );
}
