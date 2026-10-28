"use client";

import { PixelCanvas } from "./pixel-canvas";
import { drawBed, drawWindow } from "./pixel-art";
import { SceneHeader } from "./scene-header";
import { NAP_AFTER_MIN, type OfficeBot } from "./office-model";

export function NapRoom({
  nappers,
  isHidden,
  selectedId,
  onSelect,
  spotRef,
}: {
  nappers: OfficeBot[];
  isHidden: (bot: OfficeBot) => boolean;
  selectedId: string | null;
  onSelect: (id: string) => void;
  spotRef: (el: HTMLElement | null) => void;
}) {
  const visible = nappers.filter((b) => !isHidden(b));
  const beds = Math.max(2, nappers.length);
  return (
    <section
      ref={spotRef}
      aria-label="Nap room"
      className="overflow-hidden rounded-xl border"
      style={{ background: "#1b1726", borderColor: "#2a2338" }}
    >
      <SceneHeader
        title="Nap room"
        note={visible.length ? `${visible.length} sleeping` : "Open"}
      />
      <div className="px-2.5 pb-3">
        <div className="mb-2 flex items-center gap-2.5">
          <span
            className="rounded px-1.5 py-0.5 text-[10px] tracking-widest uppercase"
            style={{ background: "#2f2742", color: "#c3b1ff" }}
          >
            Quiet
          </span>
          <PixelCanvas
            width={48}
            height={30}
            draw={drawWindow}
            className="h-[30px] w-12"
          />
          <span className="text-xs" style={{ color: "#a89b8c" }}>
            {visible.length
              ? `Idle ${NAP_AFTER_MIN} min or more`
              : "No one is sleeping."}
          </span>
        </div>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(128px,1fr))] gap-2">
          {Array.from({ length: beds }, (_, i) => {
            const napper = nappers[i];
            const bot = napper && !isHidden(napper) ? napper : null;
            return (
              <button
                key={napper?.id ?? `bed-${i}`}
                type="button"
                disabled={!bot}
                onClick={() => bot && onSelect(bot.id)}
                aria-label={bot ? `${bot.name}, napping` : "Empty bed"}
                className="flex min-w-0 flex-col items-center gap-0.5 rounded-lg border p-1 enabled:cursor-pointer"
                style={{
                  background: "rgba(0,0,0,.2)",
                  borderColor:
                    selectedId !== null && bot?.id === selectedId
                      ? "#e2b15a"
                      : "rgba(255,255,255,.06)",
                }}
              >
                <PixelCanvas
                  width={120}
                  height={72}
                  draw={(ctx, t) => drawBed(ctx, t, bot)}
                  className="h-[72px] w-[120px]"
                />
                <span
                  className="max-w-full truncate text-[11px]"
                  style={{ color: bot ? "#f3ecdf" : "#6f665b" }}
                >
                  {bot ? bot.name : "Empty bed"}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
