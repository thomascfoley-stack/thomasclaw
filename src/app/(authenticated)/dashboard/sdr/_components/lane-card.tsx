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
import { LiveRunDialog } from "./live-run-dialog";
import { RunStatusBadge } from "./run-status-badge";
import { blockedText, pausedText, stamp, tokens, when } from "./sdr-format";

type Lane = RouterOutputs["sdr"]["getOverview"]["lanes"][number];

export function LaneCard({ lane, globalPaused }: { lane: Lane; globalPaused: boolean }) {
  const utils = trpc.useUtils();
  const setPaused = trpc.sdr.setPaused.useMutation({
    onError: trpcToastOnError,
    onSuccess: () => void utils.sdr.getOverview.invalidate(),
  });
  const runNow = trpc.sdr.runLaneNow.useMutation({
    onError: trpcToastOnError,
    onSuccess: () => {
      showSuccessToast("Run started. Its report appears under Runs.");
      void utils.sdr.getOverview.invalidate();
      void utils.sdr.getRuns.invalidate();
    },
  });
  const pct =
    lane.capToday && lane.capToday > 0
      ? Math.min(100, Math.round((lane.enrolledToday / lane.capToday) * 100))
      : 0;

  return (
    <Card className="gap-4">
      <CardHeader className="flex flex-row items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <CardTitle className="text-base">
            {lane.label}: {lane.title}
          </CardTitle>
          <CardDescription>{lane.scheduleLabel}</CardDescription>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {setPaused.isPending ? <Spinner /> : null}
          <Switch
            aria-label={`${lane.title} scheduled runs`}
            checked={!lane.paused}
            disabled={setPaused.isPending}
            onCheckedChange={(on) =>
              void setPaused
                .mutateAsync({ lane: lane.lane, paused: !on })
                .catch(() => undefined)
            }
          />
        </div>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <div className="flex flex-wrap gap-2">
          {lane.paused ? (
            <Badge variant="outline">{pausedText(lane.pausedReason)}</Badge>
          ) : globalPaused ? (
            <Badge variant="outline">On, but all lanes are paused</Badge>
          ) : (
            <Badge variant="secondary">On</Badge>
          )}
          {lane.running ? <Badge variant="outline">Running now</Badge> : null}
          {lane.consecutiveFailures > 0 ? (
            <Badge variant="destructive">{lane.consecutiveFailures} failed in a row</Badge>
          ) : null}
        </div>

        {lane.capToday !== null ? (
          <div className="space-y-1">
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">Enrolled by the SDR today</span>
              <span className="tabular-nums">
                {lane.enrolledToday} / {lane.capToday}
              </span>
            </div>
            <Progress value={pct} aria-label="Today against the cap" />
          </div>
        ) : null}

        <div className="text-muted-foreground space-y-1">
          <p>
            Last run:{" "}
            {lane.lastRun ? (
              <span className="text-foreground inline-flex flex-wrap items-center gap-1.5">
                <RunStatusBadge status={lane.lastRun.status} mode={lane.lastRun.mode} />
                {when(lane.lastRun.startedAt)}
                {lane.lastRun.status === "blocked"
                  ? ` · ${blockedText(lane.lastRun.blockedReason)}`
                  : ""}
              </span>
            ) : (
              "never"
            )}
          </p>
          <p>Next fire: {lane.nextFireAt ? stamp(lane.nextFireAt) : "none"}</p>
          <p>Token budget per run: {tokens(lane.tokenBudget)}</p>
        </div>

        <Collapsible>
          <CollapsibleTrigger asChild>
            <Button variant="ghost" size="sm" className="-ml-2 h-9">
              Fixed tools
              <ChevronDown className="size-4" />
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent className="space-y-1 pt-1 text-xs">
            <p className="text-muted-foreground">Monaco: {lane.monacoTools.join(", ")}</p>
            <p className="text-muted-foreground">
              Linear: {lane.linearOps.length > 0 ? lane.linearOps.join(", ") : "none"}
            </p>
          </CollapsibleContent>
        </Collapsible>

        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            className="min-h-11 sm:min-h-9"
            disabled={runNow.isPending || lane.running}
            onClick={() =>
              void runNow
                .mutateAsync({ lane: lane.lane, mode: "dry_run" })
                .catch(() => undefined)
            }
          >
            {runNow.isPending ? <Spinner /> : <Play className="size-4" />}
            Dry run
          </Button>
          <LiveRunDialog lane={lane} disabled={runNow.isPending || lane.running} />
        </div>
      </CardContent>
    </Card>
  );
}
