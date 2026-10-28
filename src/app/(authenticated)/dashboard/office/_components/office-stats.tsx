"use client";

import { AlertTriangle, Cable } from "lucide-react";
import { Badge } from "~/components/ui/badge";
import { cn } from "~/lib/utils";
import { StatusDot } from "./status-dot";
import {
  FEED_STALE_MS,
  msOf,
  relative,
  stamp,
  STATUS_LED,
  type BotStatus,
  type OfficeData,
} from "./office-model";

const TILES: { status: BotStatus; label: string; hint: string }[] = [
  { status: "working", label: "Working", hint: "at their desks right now" },
  { status: "waiting", label: "Waiting on you", hint: "need a decision" },
  { status: "blocked", label: "Blocked", hint: "stuck on an error" },
  { status: "idle", label: "Idle", hint: "on a break or napping" },
];

// The page header: what the office is, how live it is, and four big
// numbers that double as the status filter.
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
  const rooms = new Set(bots.map((b) => b.team)).size;
  const offline = count("offline") + count("unknown");
  const feedAt = feed?.receivedAt ?? null;
  const feedMs = msOf(feedAt);
  const stale = feedMs !== null && nowMs - feedMs > FEED_STALE_MS;
  const usage = feed?.usage ?? null;
  const usedPct =
    usage?.usedPercent !== null && usage?.usedPercent !== undefined
      ? Math.max(0, Math.min(100, Math.round(usage.usedPercent)))
      : null;

  return (
    <header className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-heading text-2xl font-semibold tracking-tight md:text-3xl">
              Bot Office
            </h1>
            <Badge
              variant="outline"
              className="border-chart-2/40 bg-chart-2/10 gap-1.5 pl-1.5"
            >
              <span className="relative flex size-2">
                <span className="bg-chart-2 absolute inline-flex size-full animate-ping rounded-full opacity-60" />
                <span className="bg-chart-2 relative inline-flex size-2 rounded-full" />
              </span>
              Live
            </Badge>
          </div>
          <p className="text-muted-foreground mt-1 text-sm">
            {bots.length} {bots.length === 1 ? "agent" : "agents"} in {rooms}{" "}
            {rooms === 1 ? "room" : "rooms"}
            {offline ? ` · ${offline} out of the office` : ""} · this app
            {feed ? ` and ${feed.name}` : ""}
          </p>
        </div>

        {feed && (
          <div
            className={cn(
              "bg-card flex items-center gap-3 rounded-xl border px-3 py-2 text-sm",
              stale && "border-destructive/40",
            )}
          >
            {stale ? (
              <AlertTriangle className="text-destructive size-4 shrink-0" />
            ) : (
              <Cable className="text-muted-foreground size-4 shrink-0" />
            )}
            <div className="min-w-0 leading-tight">
              <div className="font-medium">{feed.name}</div>
              <div
                className={cn(
                  "text-xs",
                  stale ? "text-destructive" : "text-muted-foreground",
                )}
              >
                {feedAt
                  ? `${stale ? "Stale, last" : "Last"} push ${relative(feedAt, nowMs)}`
                  : "Waiting for the first push"}
              </div>
            </div>
            {usage && usedPct !== null && (
              <div className="border-border ml-1 border-l pl-3 leading-tight">
                <div className="text-xs font-medium">
                  {usage.plan ? `${usage.plan} · ` : ""}
                  {usedPct}% used
                </div>
                <div className="bg-muted mt-1 h-1.5 w-24 overflow-hidden rounded-full">
                  <div
                    className={cn(
                      "h-full rounded-full",
                      usedPct > 85 ? "bg-destructive" : "bg-primary",
                    )}
                    style={{ width: `${usedPct}%` }}
                  />
                </div>
                {usage.resetsAt && (
                  <div className="text-muted-foreground mt-0.5 text-[11px]">
                    Resets {stamp(usage.resetsAt)}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      <div
        role="group"
        aria-label="Filter by status"
        className="grid grid-cols-2 gap-2 md:grid-cols-4"
      >
        {TILES.map((tile) => {
          const n = count(tile.status);
          const pressed = status === tile.status;
          return (
            <button
              key={tile.status}
              type="button"
              aria-pressed={pressed}
              onClick={() => onStatus(pressed ? "all" : tile.status)}
              className={cn(
                "bg-card hover:bg-accent/60 group relative flex min-h-[72px] cursor-pointer flex-col justify-between overflow-hidden rounded-xl border px-3.5 py-3 text-left transition-colors",
                pressed ? "ring-2 ring-offset-0" : "ring-0",
              )}
              style={
                pressed
                  ? {
                      borderColor: STATUS_LED[tile.status],
                      ["--tw-ring-color" as string]: `${STATUS_LED[tile.status]}55`,
                    }
                  : undefined
              }
            >
              <span
                aria-hidden
                className="absolute inset-x-0 top-0 h-0.5"
                style={{
                  background: STATUS_LED[tile.status],
                  opacity: pressed ? 1 : 0.5,
                }}
              />
              <div className="flex items-center gap-2">
                <StatusDot status={tile.status} />
                <span className="text-sm font-medium">{tile.label}</span>
              </div>
              <div className="flex items-baseline gap-2">
                <span className="font-heading text-3xl leading-none font-semibold tabular-nums">
                  {n}
                </span>
                <span className="text-muted-foreground truncate text-xs">
                  {pressed ? "showing only these" : tile.hint}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </header>
  );
}
