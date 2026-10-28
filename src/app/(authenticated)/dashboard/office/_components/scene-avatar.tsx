"use client";

import { STATUS_LONG, WHERE, type OfficeBot, type Place } from "./office-model";

// A clickable hit area over a bot drawn inside a scene canvas, positioned in
// the scene's own cell grid (x, y of a 16x20 person in a w x h grid).
export function SceneAvatar({
  bot,
  place,
  x,
  y,
  gridWidth,
  gridHeight,
  selected,
  onSelect,
}: {
  bot: OfficeBot;
  place: Place;
  x: number;
  y: number;
  gridWidth: number;
  gridHeight: number;
  selected: boolean;
  onSelect: (id: string) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onSelect(bot.id)}
      aria-label={`${bot.name}, ${STATUS_LONG[bot.status]}, ${WHERE[place]}`}
      className="absolute cursor-pointer rounded"
      style={{
        left: `${(x / gridWidth) * 100}%`,
        top: `${(y / gridHeight) * 100}%`,
        width: `${(16 / gridWidth) * 100}%`,
        height: `${(20 / gridHeight) * 100}%`,
        outline: selected ? "2px solid #e2b15a" : "none",
      }}
    >
      <span
        className="absolute -bottom-4 left-1/2 max-w-[130px] -translate-x-1/2 truncate rounded px-1.5 text-[10.5px] whitespace-nowrap"
        style={{ color: "#f3ecdf", background: "rgba(0,0,0,.6)" }}
      >
        {bot.name}
      </span>
    </button>
  );
}
