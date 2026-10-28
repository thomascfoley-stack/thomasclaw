"use client";

import { useEffect, useState } from "react";
import { PixelCanvas } from "./pixel-canvas";
import { drawWalker } from "./pixel-art";
import { WALK_MS, type OfficeBot } from "./office-model";

export type Walk = {
  id: string;
  sx: number;
  sy: number;
  ex: number;
  ey: number;
};

// A bot crossing the floor between rooms: placed at its start, then eased to
// its destination with a CSS transition, then handed back to the room.
export function OfficeWalker({
  walk,
  bot,
  onDone,
}: {
  walk: Walk;
  bot: OfficeBot;
  onDone: (id: string) => void;
}) {
  const [arrived, setArrived] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setArrived(true));
    const timer = window.setTimeout(() => onDone(walk.id), WALK_MS);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [walk.id, onDone]);
  const x = arrived ? walk.ex : walk.sx;
  const y = arrived ? walk.ey : walk.sy;
  return (
    <div
      className="pointer-events-none absolute top-0 left-0 z-10 flex flex-col items-center"
      style={{
        transform: `translate(${x - 24}px, ${y - 40}px)`,
        transition: `transform ${WALK_MS}ms ease-in-out`,
      }}
    >
      <PixelCanvas
        width={48}
        height={66}
        draw={(ctx, t) => drawWalker(ctx, t, bot)}
        className="h-[66px] w-12"
      />
      <span
        className="rounded px-1.5 text-[10px] whitespace-nowrap"
        style={{ color: "#f3ecdf", background: "rgba(0,0,0,.6)" }}
      >
        {bot.name}
      </span>
    </div>
  );
}
