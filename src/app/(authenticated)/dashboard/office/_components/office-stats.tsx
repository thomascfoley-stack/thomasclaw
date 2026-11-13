"use client";

import { AlertTriangle, Cable } from "lucide-react";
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

const CHIPS: { status: BotStatus; label: string; hint: string }[] = [
  { status: "working", label: "Working", hint: "at their desks right now" },
  { status: "waiting", label: "Waiting", hint: "need a decision from you" },
  { status: "blocked", label: "Blocked", hint: "stuck on an error" },
  { status: "idle", label: "Idle", hint: "on a break or napping" },
];

// The office's header, slim enough to float over the map: what it is, how
// live it is, and four counts that double as the status filter.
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
    <header className="bg-card/95 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border px-3 py-2 shadow-lg backdrop-blur">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <h1 className="font-heading text-base leading-tight font-semibold tracking-tight">
            Bot Office
          </h1>
          <span className="text-muted-foreground flex items-center gap-1.5 text-xs">
            <span aria-hidden className="bg-chart-2 size-1.5 rounded-full" />
            Live
          </span>
        </div>
        <p className="text-muted-foreground text-xs">
          {bots.length} {bots.length === 1 ? "agent" : "agents"} in {rooms}{" "}
          {rooms === 1 ? "room" : "rooms"}
          {offline ? ` · ${offline} out` : ""}
          {feed ? ` · with ${feed.name}` : ""}
        </p>
      </div>

      <div
        role="group"
        aria-label="Filter by status"
        className="flex flex-wrap items-center gap-1.5"
      >
        {CHIPS.map((chip) => {
          const pressed = status === chip.status;
          return (
            <button
              key={chip.status}
              type="button"
              aria-pressed={pressed}
              title={pressed ? "Showing only these" : chip.hint}
              onClick={() => onStatus(pressed ? "all" : chip.status)}
              className={cn(
                "hover:bg-accent flex h-10 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-xs transition-colors md:h-8",
                pressed ? "bg-accent" : "bg-background/60",
              )}
              style={
                pressed ? { borderColor: STATUS_LED[chip.status] } : undefined
              }
            >
              <StatusDot status={chip.status} />
              <span className="font-heading text-sm font-semibold tabular-nums">
                {count(chip.status)}
              </span>
              <span className="text-muted-foreground">{chip.label}</span>
            </button>
          );
        })}
      </div>

      {feed && (
        <div
          className={cn(
            "flex items-center gap-2 rounded-lg border px-2.5 py-1 text-xs",
            stale && "border-destructive/40",
          )}
          title={
            usage?.resetsAt ? `Resets ${stamp(usage.resetsAt)}` : undefined
          }
        >
          {stale ? (
            <AlertTriangle className="text-destructive size-3.5 shrink-0" />
          ) : (
            <Cable className="text-muted-foreground size-3.5 shrink-0" />
          )}
          <div className="min-w-0 leading-tight">
            <div className="font-medium">{feed.name}</div>
            <div
              className={stale ? "text-destructive" : "text-muted-foreground"}
            >
              {feedAt
                ? `${stale ? "Stale, last" : "Last"} push ${relative(feedAt, nowMs)}`
                : "Waiting for the first push"}
            </div>
          </div>
          {usage && usedPct !== null && (
            <div className="border-border border-l pl-2 leading-tight">
              <div className="font-medium">
                {usage.plan ? `${usage.plan} · ` : ""}
                {usedPct}% used
              </div>
              <div className="bg-muted mt-1 h-1 w-20 overflow-hidden rounded-full">
                <div
                  className={cn(
                    "h-full rounded-full",
                    usedPct > 85 ? "bg-destructive" : "bg-primary",
                  )}
                  style={{ width: `${usedPct}%` }}
                />
              </div>
            </div>
          )}
        </div>
      )}
    </header>
  );
}
