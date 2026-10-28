"use client";

import { PixelCanvas } from "./pixel-canvas";
import { drawYard } from "./pixel-art";
import { SceneAnchor } from "./scene-anchor";
import { SceneAvatar } from "./scene-avatar";
import { SceneHeader } from "./scene-header";
import type { OfficeBot } from "./office-model";

const W = 160;
const H = 70;

export function BackyardScene({
  bench,
  left,
  right,
  selectedId,
  onSelect,
  spotRef,
}: {
  bench: OfficeBot | null;
  left: OfficeBot | null;
  right: OfficeBot | null;
  selectedId: string | null;
  onSelect: (id: string) => void;
  spotRef: (key: string) => (el: HTMLElement | null) => void;
}) {
  const outside = [bench, left, right].filter(Boolean).length;
  return (
    <section
      aria-label="Backyard"
      className="overflow-hidden rounded-xl border"
      style={{ background: "#1d3a22", borderColor: "#24452a" }}
    >
      <SceneHeader
        title="Backyard"
        note={outside ? `${outside} outside` : "Open"}
      />
      <div className="relative mx-2.5 mb-6">
        <PixelCanvas
          width={480}
          height={210}
          draw={(ctx, t) => drawYard(ctx, t, bench, left, right)}
          label="Backyard with a tree, a bench, and a tennis court"
          className="aspect-[480/210] h-auto w-full rounded-lg"
        />
        <SceneAnchor
          x={29}
          y={30}
          gridWidth={W}
          gridHeight={H}
          spotRef={spotRef("yard")}
        />
        <SceneAnchor
          x={62}
          y={34}
          gridWidth={W}
          gridHeight={H}
          spotRef={spotRef("court-left")}
        />
        <SceneAnchor
          x={134}
          y={34}
          gridWidth={W}
          gridHeight={H}
          spotRef={spotRef("court-right")}
        />
        {bench && (
          <SceneAvatar
            bot={bench}
            place="yard"
            x={29}
            y={30}
            gridWidth={W}
            gridHeight={H}
            selected={selectedId === bench.id}
            onSelect={onSelect}
          />
        )}
        {left && (
          <SceneAvatar
            bot={left}
            place="court-left"
            x={62}
            y={34}
            gridWidth={W}
            gridHeight={H}
            selected={selectedId === left.id}
            onSelect={onSelect}
          />
        )}
        {right && (
          <SceneAvatar
            bot={right}
            place="court-right"
            x={134}
            y={34}
            gridWidth={W}
            gridHeight={H}
            selected={selectedId === right.id}
            onSelect={onSelect}
          />
        )}
        {!left && !right && (
          <span
            className="absolute top-[70%] left-1/2 -translate-x-1/5 rounded px-1.5 py-0.5 text-[11px] whitespace-nowrap"
            style={{
              color: "rgba(255,255,255,.85)",
              background: "rgba(0,0,0,.45)",
            }}
          >
            Court open. Needs two idle bots.
          </span>
        )}
      </div>
    </section>
  );
}
