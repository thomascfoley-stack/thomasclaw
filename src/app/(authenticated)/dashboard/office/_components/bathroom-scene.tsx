"use client";

import { PixelCanvas } from "./pixel-canvas";
import { drawBath } from "./pixel-art";
import { SceneAnchor } from "./scene-anchor";
import { SceneAvatar } from "./scene-avatar";
import { SceneHeader } from "./scene-header";
import type { OfficeBot } from "./office-model";

export function BathroomScene({
  bot,
  selectedId,
  onSelect,
  spotRef,
}: {
  bot: OfficeBot | null;
  selectedId: string | null;
  onSelect: (id: string) => void;
  spotRef: (el: HTMLElement | null) => void;
}) {
  return (
    <section
      aria-label="Bathroom"
      className="overflow-hidden rounded-xl border"
      style={{ background: "#1e2a31", borderColor: "#2b3a44" }}
    >
      <SceneHeader title="Bathroom" note={bot ? "Occupied" : "Open"} />
      <div className="relative mx-2.5 mb-6">
        <PixelCanvas
          width={240}
          height={132}
          draw={(ctx, t) => drawBath(ctx, t, bot)}
          label="Bathroom with a stall, mirror, and sink"
          className="aspect-[240/132] h-auto w-full rounded-lg"
        />
        <SceneAnchor
          x={36}
          y={12}
          gridWidth={80}
          gridHeight={44}
          spotRef={spotRef}
        />
        {bot && (
          <SceneAvatar
            bot={bot}
            place="bath"
            x={36}
            y={12}
            gridWidth={80}
            gridHeight={44}
            selected={selectedId === bot.id}
            onSelect={onSelect}
          />
        )}
      </div>
    </section>
  );
}
