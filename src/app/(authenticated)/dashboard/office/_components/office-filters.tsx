"use client";

import { Button } from "~/components/ui/button";
import { StatusDot } from "./status-dot";
import {
  STATUS_LONG,
  STATUS_ORDER,
  type BotStatus,
  type OfficeBot,
} from "./office-model";

export function OfficeFilters({
  bots,
  teams,
  team,
  status,
  onTeam,
  onStatus,
}: {
  bots: OfficeBot[];
  teams: string[];
  team: string;
  status: BotStatus | "all";
  onTeam: (team: string) => void;
  onStatus: (status: BotStatus | "all") => void;
}) {
  const matching = (t: string, s: BotStatus | "all") =>
    bots.filter(
      (b) => (t === "all" || b.team === t) && (s === "all" || b.status === s),
    ).length;
  return (
    <nav aria-label="Filters" className="flex flex-col gap-1.5">
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        <span className="text-muted-foreground w-12 shrink-0 text-[11px] tracking-wider uppercase">
          Team
        </span>
        {["all", ...teams].map((t) => (
          <Button
            key={t}
            size="sm"
            variant={team === t ? "default" : "outline"}
            aria-pressed={team === t}
            onClick={() => onTeam(t)}
            className="h-8 shrink-0 rounded-full"
          >
            {t === "all" ? "All teams" : t}
            <span className="font-mono opacity-70">{matching(t, status)}</span>
          </Button>
        ))}
      </div>
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        <span className="text-muted-foreground w-12 shrink-0 text-[11px] tracking-wider uppercase">
          Status
        </span>
        {(["all", ...STATUS_ORDER] as const).map((s) => (
          <Button
            key={s}
            size="sm"
            variant={status === s ? "default" : "outline"}
            aria-pressed={status === s}
            onClick={() => onStatus(s)}
            className="h-8 shrink-0 rounded-full"
          >
            {s !== "all" && <StatusDot status={s} />}
            {s === "all" ? "All statuses" : STATUS_LONG[s]}
            <span className="font-mono opacity-70">{matching(team, s)}</span>
          </Button>
        ))}
      </div>
    </nav>
  );
}
