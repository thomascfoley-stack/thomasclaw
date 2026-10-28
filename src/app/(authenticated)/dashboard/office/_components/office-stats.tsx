"use client";

import { AlertTriangle } from "lucide-react";
import { Card, CardContent } from "~/components/ui/card";
import { Progress } from "~/components/ui/progress";
import { cn } from "~/lib/utils";
import { StatusDot } from "./status-dot";
import {
  FEED_STALE_MS,
  isActiveToday,
  msOf,
  relative,
  stamp,
  type BotStatus,
  type OfficeData,
} from "./office-model";

const TILES: { label: string; status: BotStatus | null }[] = [
  { label: "Working now", status: "working" },
  { label: "Waiting on you", status: "waiting" },
  { label: "Blocked", status: "blocked" },
  { label: "Active today", status: null },
];

export function OfficeStats({
  data,
  nowMs,
  status,
  onStatus,
}: {
  data: OfficeData;
  nowMs: number;
  status: BotStatus | "all";
  onStatus: (status: BotStatus | "all") => void;
}) {
  const { bots, feed } = data;
  const count = (s: BotStatus) => bots.filter((b) => b.status === s).length;
  const activeToday = bots.filter((b) => isActiveToday(b, nowMs)).length;
  const feedAt = feed?.receivedAt ?? null;
  const feedMs = msOf(feedAt);
  const stale = feedMs !== null && nowMs - feedMs > FEED_STALE_MS;
  const usage = feed?.usage ?? null;
  const usedPct =
    usage?.usedPercent !== null && usage?.usedPercent !== undefined
      ? Math.max(0, Math.min(100, usage.usedPercent))
      : null;

  return (
    <div className="flex flex-col gap-3">
      {stale && feed && (
        <div
          role="status"
          className="border-destructive/40 bg-destructive/10 text-foreground flex items-start gap-2 rounded-lg border px-3 py-2 text-sm"
        >
          <AlertTriangle className="text-destructive mt-0.5 size-4 shrink-0" />
          <span>
            {feed.name} last pushed {relative(feedAt, nowMs)} ({stamp(feedAt)}).
            Its desks show that snapshot until the next push.
          </span>
        </div>
      )}
      <Card className="py-4">
        <CardContent className="flex flex-col gap-4 px-4 lg:flex-row lg:items-center">
          <div className="min-w-0 lg:w-64 lg:shrink-0">
            <h1 className="text-xl font-semibold md:text-2xl">Bot Office</h1>
            <p className="text-muted-foreground mt-1 text-sm">
              {bots.length} {bots.length === 1 ? "agent" : "agents"} on the
              floor. Live, refreshed every 15 seconds.
            </p>
            {feed && (
              <p className="text-muted-foreground mt-0.5 text-xs">
                {feed.name}:{" "}
                {feedAt
                  ? `last push ${relative(feedAt, nowMs)}`
                  : "waiting for the first push"}
              </p>
            )}
          </div>
          <div className="grid flex-1 grid-cols-2 gap-2 sm:grid-cols-4">
            {TILES.map((tile) => {
              const n = tile.status === null ? activeToday : count(tile.status);
              const tileStatus = tile.status;
              const pressed = tileStatus !== null && status === tileStatus;
              return (
                <button
                  key={tile.label}
                  type="button"
                  disabled={tileStatus === null}
                  aria-pressed={tileStatus === null ? undefined : pressed}
                  onClick={() =>
                    tileStatus && onStatus(pressed ? "all" : tileStatus)
                  }
                  className={cn(
                    "bg-muted/50 enabled:hover:bg-muted rounded-lg border px-3 py-2.5 text-left transition-colors enabled:cursor-pointer",
                    pressed ? "border-ring" : "border-transparent",
                  )}
                >
                  <div className="flex items-center gap-2 font-mono text-2xl leading-none font-semibold">
                    {tileStatus && <StatusDot status={tileStatus} />}
                    {n}
                  </div>
                  <div className="text-muted-foreground mt-1 text-xs">
                    {tile.label}
                  </div>
                </button>
              );
            })}
          </div>
          {usage && (
            <div className="text-muted-foreground flex flex-col gap-1.5 text-xs lg:w-60 lg:shrink-0">
              <div className="flex flex-wrap gap-x-3 gap-y-1">
                <span>
                  Plan{" "}
                  <b className="text-foreground">{usage.plan ?? "unknown"}</b>
                </span>
                <span>
                  Used{" "}
                  <b className="text-foreground">
                    {usedPct !== null ? `${usedPct}%` : "unknown"}
                  </b>
                </span>
                <span>
                  Resets{" "}
                  <b className="text-foreground">{stamp(usage.resetsAt)}</b>
                </span>
              </div>
              <Progress value={usedPct ?? 0} className="h-1.5" />
              <div className="truncate">
                Top:{" "}
                {usage.topConsumers.length
                  ? usage.topConsumers
                      .slice(0, 4)
                      .map((c) => `${c.name} ${c.share}`)
                      .join(", ")
                  : "none reported"}
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
