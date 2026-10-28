"use client";

import { cn } from "~/lib/utils";
import { PixelCanvas } from "./pixel-canvas";
import { drawDesk } from "./pixel-art";
import { StatusDot } from "./status-dot";
import {
  SHORT_PLACE,
  STATUS_LED,
  STATUS_LONG,
  STATUS_SHORT,
  WHERE,
  type OfficeBot,
  type Place,
} from "./office-model";

export function DeskPod({
  bot,
  place,
  selected,
  hidden,
  onSelect,
  spotRef,
}: {
  bot: OfficeBot;
  place: Place | "walk";
  selected: boolean;
  hidden: boolean;
  onSelect: (id: string) => void;
  spotRef: (el: HTMLElement | null) => void;
}) {
  const away = place !== "desk";
  const empty = bot.status === "offline" || bot.status === "unknown";
  const task = bot.currentTask ?? "No current task reported";
  return (
    <button
      ref={spotRef}
      type="button"
      onClick={() => onSelect(bot.id)}
      aria-pressed={selected}
      aria-label={`${bot.name}, ${STATUS_LONG[bot.status]}, ${WHERE[place]}. ${task}`}
      className={cn(
        "flex min-w-0 cursor-pointer flex-col items-center gap-1 rounded-[10px] border p-1.5 text-left transition-colors",
        hidden && "hidden",
      )}
      style={{
        background: selected ? "rgba(226,177,90,.16)" : "rgba(0,0,0,.22)",
        borderColor: selected ? "#e2b15a" : "rgba(255,255,255,.07)",
      }}
    >
      <div
        title={task}
        className="min-h-8 w-full rounded-md px-1.5 py-1 text-[10.5px] leading-[1.3]"
        style={{
          background: empty ? "#cfc8bc" : "#f3ecdf",
          color: "#2a241c",
          opacity: away ? 0.7 : 1,
        }}
      >
        <p className="line-clamp-2">{task}</p>
      </div>
      <div className="relative">
        <PixelCanvas
          width={96}
          height={84}
          draw={(ctx, t) => drawDesk(ctx, t, bot, place)}
          className="h-[84px] w-24"
          style={{ opacity: empty ? 0.55 : 1 }}
        />
        {away && (
          <span
            className="absolute top-5 right-0 rounded px-1.5 text-[9.5px]"
            style={{ background: "rgba(0,0,0,.72)", color: "#f3ecdf" }}
          >
            {SHORT_PLACE[place]}
          </span>
        )}
      </div>
      <div className="w-full min-w-0 text-center">
        <div
          className="truncate text-xs font-semibold"
          style={{ color: "#f3ecdf" }}
        >
          {bot.name}
        </div>
        <div
          className="flex items-center justify-center gap-1 text-[10.5px]"
          style={{ color: STATUS_LED[bot.status] }}
        >
          <StatusDot status={bot.status} />
          {STATUS_SHORT[bot.status]}
        </div>
      </div>
    </button>
  );
}
