"use client";

import { useRef, type PointerEvent } from "react";
import { fitRig, type AvatarRig } from "~/lib/live-avatar/rig";
import { cn } from "~/lib/utils";
import {
  dragPart,
  listParts,
  ovalOf,
  PART_COLOURS,
  partKey,
  samePart,
  type RigGrip,
  type RigPart,
} from "./avatar-rig-parts";

interface AvatarRigOverlayProps {
  rig: AvatarRig;
  selected: RigPart | null;
  onSelect: (part: RigPart) => void;
  onChange: (rig: AvatarRig) => void;
}

interface Drag {
  part: RigPart;
  grip: RigGrip;
  x: number;
  y: number;
  rig: AvatarRig;
}

// The marks on an avatar's picture, laid over it: a named oval per part, which
// drags to move. The selected one has a grip on its right for its width,
// one underneath for its height and, if it sways, a square where it is
// attached.
export function AvatarRigOverlay({
  rig,
  selected,
  onSelect,
  onChange,
}: AvatarRigOverlayProps) {
  const ref = useRef<SVGSVGElement>(null);
  const drag = useRef<Drag | null>(null);

  const at = (event: PointerEvent) => {
    const box = ref.current?.getBoundingClientRect();
    if (!box?.width) return { x: 0, y: 0 };
    return {
      x: (event.clientX - box.left) / box.width,
      y: (event.clientY - box.top) / box.height,
    };
  };
  const grab = (part: RigPart, grip: RigGrip) => (event: PointerEvent) => {
    event.preventDefault();
    event.stopPropagation();
    ref.current?.setPointerCapture(event.pointerId);
    drag.current = { part, grip, ...at(event), rig };
    onSelect(part);
  };
  const move = (event: PointerEvent) => {
    const held = drag.current;
    if (!held) return;
    const point = at(event);
    onChange(
      fitRig(
        dragPart(
          held.rig,
          held.part,
          held.grip,
          point.x - held.x,
          point.y - held.y,
        ),
      ),
    );
  };
  const drop = () => {
    drag.current = null;
  };

  // Small parts are drawn last, so they stay on top and easy to grab.
  const parts = listParts(rig).sort(
    (a, b) =>
      (ovalOf(rig, b.part)?.rx ?? 0) * (ovalOf(rig, b.part)?.ry ?? 0) -
      (ovalOf(rig, a.part)?.rx ?? 0) * (ovalOf(rig, a.part)?.ry ?? 0),
  );

  return (
    <>
      <svg
        ref={ref}
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        className="absolute inset-0 size-full touch-none select-none"
        onPointerMove={move}
        onPointerUp={drop}
        onPointerCancel={drop}
      >
        {parts.map(({ part, label }) => {
          const oval = ovalOf(rig, part);
          if (!oval) return null;
          const colour = PART_COLOURS[part.kind];
          const on = samePart(part, selected);
          const shape = {
            cx: oval.cx * 100,
            cy: oval.cy * 100,
            rx: oval.rx * 100,
            ry: oval.ry * 100,
          };
          return (
            <g key={partKey(part)}>
              <title>{label}</title>
              <ellipse
                {...shape}
                fill="none"
                stroke="#000"
                strokeOpacity={0.55}
                strokeWidth={on ? 4.5 : 3.5}
                vectorEffect="non-scaling-stroke"
                pointerEvents="none"
              />
              <ellipse
                {...shape}
                fill={on ? colour : "transparent"}
                fillOpacity={on ? 0.14 : 0}
                stroke={colour}
                strokeWidth={on ? 2.5 : 1.5}
                vectorEffect="non-scaling-stroke"
                // The head is grabbed by its outline only, so a click that
                // just misses an eye doesn't drag the whole head away.
                pointerEvents={part.kind === "head" ? "stroke" : "all"}
                className="cursor-move"
                onPointerDown={grab(part, "move")}
              />
              {on && "ax" in oval && (
                <>
                  <line
                    x1={oval.ax * 100}
                    y1={oval.ay * 100}
                    x2={shape.cx}
                    y2={shape.cy}
                    stroke={colour}
                    strokeWidth={1.5}
                    strokeDasharray="3 3"
                    vectorEffect="non-scaling-stroke"
                    pointerEvents="none"
                  />
                  <rect
                    x={oval.ax * 100 - 1.8}
                    y={oval.ay * 100 - 1.8}
                    width={3.6}
                    height={3.6}
                    fill={colour}
                    stroke="#000"
                    strokeWidth={1}
                    vectorEffect="non-scaling-stroke"
                    className="cursor-crosshair"
                    onPointerDown={grab(part, "anchor")}
                  >
                    <title>Where it is attached</title>
                  </rect>
                </>
              )}
              {on && (
                <>
                  <circle
                    cx={shape.cx + shape.rx}
                    cy={shape.cy}
                    r={1.7}
                    fill={colour}
                    stroke="#000"
                    strokeWidth={1}
                    vectorEffect="non-scaling-stroke"
                    className="cursor-ew-resize"
                    onPointerDown={grab(part, "rx")}
                  />
                  <circle
                    cx={shape.cx}
                    cy={shape.cy + shape.ry}
                    r={1.7}
                    fill={colour}
                    stroke="#000"
                    strokeWidth={1}
                    vectorEffect="non-scaling-stroke"
                    className="cursor-ns-resize"
                    onPointerDown={grab(part, "ry")}
                  />
                </>
              )}
            </g>
          );
        })}
      </svg>
      {parts.map(({ part, label }) => {
        const oval = ovalOf(rig, part);
        if (!oval) return null;
        return (
          <span
            key={partKey(part)}
            aria-hidden="true"
            className={cn(
              "pointer-events-none absolute -translate-x-1/2 -translate-y-full rounded px-1 text-[10px] leading-4 font-medium whitespace-nowrap text-black",
              samePart(part, selected) ? "opacity-100" : "opacity-85",
            )}
            style={{
              left: `${oval.cx * 100}%`,
              // Kept inside the picture when the part touches its top.
              top: `max(1rem, ${(oval.cy - oval.ry) * 100}%)`,
              background: PART_COLOURS[part.kind],
            }}
          >
            {label}
          </span>
        );
      })}
    </>
  );
}
