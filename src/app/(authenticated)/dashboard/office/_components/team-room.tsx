"use client";

import { cn } from "~/lib/utils";
import { DeskPod } from "./desk-pod";
import { roomTheme, type OfficeBot, type Place } from "./office-model";

export function TeamRoom({
  team,
  bots,
  sourceLabel,
  wide,
  placeOf,
  isHidden,
  selectedId,
  onSelect,
  spotRef,
}: {
  team: string;
  bots: OfficeBot[];
  sourceLabel: string;
  wide: boolean;
  placeOf: (id: string) => Place | "walk";
  isHidden: (bot: OfficeBot) => boolean;
  selectedId: string | null;
  onSelect: (id: string) => void;
  spotRef: (key: string) => (el: HTMLElement | null) => void;
}) {
  const theme = roomTheme(team);
  const shown = bots.filter((b) => !isHidden(b)).length;
  const total = bots.length;
  return (
    <section
      aria-label={team}
      className={cn(
        "min-w-0 overflow-hidden rounded-xl border",
        wide && "md:col-span-2",
      )}
      style={{ background: theme.floor, borderColor: theme.rug }}
    >
      <div
        className="flex items-baseline justify-between gap-2 px-3 pt-2.5 pb-2"
        style={{
          background: theme.wall,
          borderTop: `3px solid ${theme.accent}`,
          borderBottom: `4px solid ${theme.rug}`,
        }}
      >
        <span
          className="min-w-0 truncate text-[13px] font-semibold tracking-wide uppercase"
          style={{ color: theme.accent }}
        >
          {team}
        </span>
        <span
          className="shrink-0 text-xs whitespace-nowrap"
          style={{ color: "#a89b8c" }}
        >
          {sourceLabel} ·{" "}
          {shown === total
            ? `${total} ${total === 1 ? "bot" : "bots"}`
            : `${shown} of ${total}`}
        </span>
      </div>
      <div
        className="grid grid-cols-[repeat(auto-fill,minmax(112px,1fr))] gap-2 p-2"
        style={{
          backgroundImage: `linear-gradient(${theme.rug} 1px, transparent 1px), linear-gradient(90deg, ${theme.rug} 1px, transparent 1px)`,
          backgroundSize: "24px 24px",
        }}
      >
        {bots.map((bot) => (
          <DeskPod
            key={bot.id}
            bot={bot}
            place={placeOf(bot.id)}
            selected={selectedId === bot.id}
            hidden={isHidden(bot)}
            onSelect={onSelect}
            spotRef={spotRef(`desk:${bot.id}`)}
          />
        ))}
        {shown === 0 && (
          <p className="col-span-full m-2 text-xs" style={{ color: "#a89b8c" }}>
            No desks match this filter.
          </p>
        )}
      </div>
    </section>
  );
}
