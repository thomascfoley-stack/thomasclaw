"use client";

import { useRef, type PointerEvent } from "react";
import { outlinePath } from "~/lib/live-avatar/outline";
import { fitRig, type AvatarRig } from "~/lib/live-avatar/rig";
import { cn } from "~/lib/utils";
import {
  dragPart,
  listParts,
  ovalOf,
  colourOf,
  partKey,
  samePart,
  type RigGrip,
  type RigPart,
} from "./avatar-rig-parts";

interface AvatarRigOverlayProps {
  rig: AvatarRig;
  selected: RigPart | null;
  // How many times larger than usual the picture is shown.
  zoom: number;
  // A shape is being drawn on top: the marks only show where things are.
  faint: boolean;
  onSelect: (part: RigPart) => void;
  // A drag is about to change the rig.
  onDragStart: () => void;
  onChange: (rig: AvatarRig) => void;
}

interface Drag {
  part: RigPart;
  grip: RigGrip;
  // Which finger or mouse holds it, and where on the screen it started: the
  // picture itself may move when the tools for the part appear.
  pointer: number;
  x: number;
  y: number;
  rig: AvatarRig;
  moved: boolean;
}

// The marks on an avatar's picture, laid over it: a named shape per part (an
// oval, or its exact outline once one is drawn), which drags to move. The
// selected one has a grip on its right for its width, one underneath for its
// height and, if it sways, a square where it is attached.
export function AvatarRigOverlay({
  rig,
  selected,
  zoom,
  faint,
  onSelect,
  onDragStart,
  onChange,
}: AvatarRigOverlayProps) {
  const ref = useRef<SVGSVGElement>(null);
  const drag = useRef<Drag | null>(null);

  const grab = (part: RigPart, grip: RigGrip) => (event: PointerEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (!event.isPrimary) return;
    ref.current?.setPointerCapture(event.pointerId);
    ref.current?.focus({ preventScroll: true });
    drag.current = {
      part,
      grip,
      pointer: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      rig,
      moved: false,
    };
    onSelect(part);
  };
  const move = (event: PointerEvent) => {
    const held = drag.current;
    const box = ref.current?.getBoundingClientRect();
    if (held?.pointer !== event.pointerId || !box?.width) return;
    const dx = (event.clientX - held.x) / box.width;
    const dy = (event.clientY - held.y) / box.height;
    if (!held.moved) {
      // A press that barely moves is a click on the part, not a drag.
      if (Math.hypot(dx, dy) * zoom < 0.006) return;
      held.moved = true;
      onDragStart();
    }
    onChange(fitRig(dragPart(held.rig, held.part, held.grip, dx, dy)));
  };
  const drop = (event: PointerEvent) => {
    if (drag.current?.pointer === event.pointerId) drag.current = null;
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
        tabIndex={-1}
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        className={cn(
          "absolute inset-0 size-full touch-none outline-none select-none",
          faint && "pointer-events-none opacity-60",
        )}
        onPointerMove={move}
        onPointerUp={drop}
        onPointerCancel={drop}
      >
        {parts.map(({ part, label }) => {
          const oval = ovalOf(rig, part);
          if (!oval) return null;
          const colour = colourOf(rig, part);
          const on = samePart(part, selected);
          const Mark = oval.outline ? "path" : "ellipse";
          const mark = oval.outline
            ? {
                d: outlinePath(oval.outline, 100),
                fillRule: "evenodd" as const,
              }
            : {
                cx: oval.cx * 100,
                cy: oval.cy * 100,
                rx: oval.rx * 100,
                ry: oval.ry * 100,
              };
          const shape = {
            cx: oval.cx * 100,
            cy: oval.cy * 100,
            rx: oval.rx * 100,
            ry: oval.ry * 100,
          };
          return (
            <g key={partKey(part)}>
              <title>{label}</title>
              <Mark
                {...mark}
                fill="none"
                stroke="#000"
                strokeOpacity={0.55}
                strokeWidth={on ? 4.5 : 3.5}
                vectorEffect="non-scaling-stroke"
                pointerEvents="none"
              />
              <Mark
                {...mark}
                fill={on ? colour : "transparent"}
                fillOpacity={on && !faint ? 0.14 : 0}
                stroke={colour}
                strokeWidth={on ? 2.5 : 1.5}
                vectorEffect="non-scaling-stroke"
                // The head is grabbed by its outline only, so a click that
                // just misses an eye doesn't drag the whole head away.
                pointerEvents={
                  faint ? "none" : part.kind === "head" ? "stroke" : "all"
                }
                className="cursor-move"
                onPointerDown={grab(part, "move")}
              />
              {on && !faint && "ax" in oval && (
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
                    x={oval.ax * 100 - 1.8 / zoom}
                    y={oval.ay * 100 - 1.8 / zoom}
                    width={3.6 / zoom}
                    height={3.6 / zoom}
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
              {on && !faint && (
                <>
                  <circle
                    cx={shape.cx + shape.rx}
                    cy={shape.cy}
                    r={1.7 / zoom}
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
                    r={1.7 / zoom}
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
        if (!oval || faint || zoom > 1) return null;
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
              background: colourOf(rig, part),
            }}
          >
            {label}
          </span>
        );
      })}
    </>
  );
}
