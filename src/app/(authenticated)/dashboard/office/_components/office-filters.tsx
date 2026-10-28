"use client";

import { cn } from "~/lib/utils";
import { roomTheme, type BotStatus, type OfficeBot } from "./office-model";

// One scrollable row of room chips. The status filter lives in the stat
// tiles above, so this row only picks the room.
export function OfficeFilters({
  bots,
  teams,
  team,
  status,
  onTeam,
}: {
  bots: OfficeBot[];
  teams: string[];
  team: string;
  status: BotStatus | "all";
  onTeam: (team: string) => void;
}) {
  const matching = (t: string) =>
    bots.filter(
      (b) =>
        (t === "all" || b.team === t) &&
        (status === "all" || b.status === status),
    ).length;
  const chip = (t: string, label: string, accent: string | null) => {
    const on = team === t;
    return (
      <button
        key={t}
        type="button"
        aria-pressed={on}
        onClick={() => onTeam(t)}
        className={cn(
          "flex h-9 shrink-0 cursor-pointer items-center gap-2 rounded-full border px-3 text-sm transition-colors",
          on
            ? "bg-foreground text-background border-foreground"
            : "bg-card hover:bg-accent text-foreground",
        )}
      >
        {accent && (
          <span
            aria-hidden
            className="size-2 rounded-full"
            style={{ background: accent }}
          />
        )}
        <span className="whitespace-nowrap">{label}</span>
        <span
          className={cn(
            "rounded-full px-1.5 text-xs tabular-nums",
            on ? "bg-background/20" : "bg-muted text-muted-foreground",
          )}
        >
          {matching(t)}
        </span>
      </button>
    );
  };
  return (
    <nav
      aria-label="Rooms"
      className="-mx-3 flex items-center gap-2 overflow-x-auto px-3 pb-1 md:-mx-4 md:px-4"
    >
      {chip("all", "All rooms", null)}
      {teams.map((t) => chip(t, t, roomTheme(t).accent))}
    </nav>
  );
}
