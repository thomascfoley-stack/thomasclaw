"use client";

import dayjs from "~/lib/dayjs";
import { PixelCanvas } from "./pixel-canvas";
import { drawLobby } from "./pixel-art";

export function OfficeLobby({ nowMs }: { nowMs: number }) {
  return (
    <div
      className="flex items-center gap-3 rounded-[10px] px-2.5 py-1.5"
      style={{ background: "#14110e", color: "#f3ecdf" }}
    >
      <span
        className="rounded border px-2 py-0.5 text-[11px] tracking-widest uppercase"
        style={{ borderColor: "#e2b15a", color: "#e2b15a" }}
      >
        Lobby
      </span>
      <PixelCanvas
        width={60}
        height={42}
        draw={drawLobby}
        className="h-[42px] w-[60px]"
      />
      <span className="ml-auto text-right">
        <span className="block text-[10px]" style={{ color: "#a89b8c" }}>
          Floor clock
        </span>
        <strong className="font-mono text-[15px]">
          {dayjs(nowMs).format("ddd h:mm A")}
        </strong>
      </span>
    </div>
  );
}
