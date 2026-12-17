"use client";

import {
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { outlinePath, ovalRing, type Outline } from "~/lib/live-avatar/outline";
import {
  evenOutline,
  gripNear,
  gripsOf,
  pullOutline,
  type OutlineGrip,
} from "~/lib/live-avatar/reshape";
import { fitRig, type AvatarRig } from "~/lib/live-avatar/rig";
import { cn } from "~/lib/utils";
import {
  dragPart,
  listParts,
  ovalOf,
  colourOf,
  partKey,
  samePart,
  setOutline,
  type RigGrip,
  type RigPart,
} from "./avatar-rig-parts";

interface AvatarRigOverlayProps {
  rig: AvatarRig;
  selected: RigPart | null;
  // How many times larger than usual the picture is shown.
  zoom: number;
  // Goes up when better marks have come, which then slide into place.
  improved: number;
  // A shape is being drawn on top: the marks only show where things are.
  faint: boolean;
  onSelect: (part: RigPart) => void;
  // A drag is about to change the rig.
  onDragStart: () => void;
  onChange: (rig: AvatarRig) => void;
}

interface Drag {
  part: RigPart;
  // A grip of the whole part, or the point of its edge that is being pulled.
  grip: RigGrip | (OutlineGrip & { outline: Outline });
  // Which finger or mouse holds it, and where on the screen it started: the
  // picture itself may move when the tools for the part appear.
  pointer: number;
  x: number;
  y: number;
  rig: AvatarRig;
  moved: boolean;
}

// How far apart the dots on an edge are, in fractions of the picture as it is
// shown, and how far to either side the edge follows one that is pulled.
const APART = 0.06;
const FOLLOWS = 1.5;
// How far one press of an arrow key goes: a pixel of the kept picture.
const NUDGE = 1 / 512;
const ARROWS: Record<string, readonly [number, number]> = {
  ArrowLeft: [-NUDGE, 0],
  ArrowRight: [NUDGE, 0],
  ArrowUp: [0, -NUDGE],
  ArrowDown: [0, NUDGE],
};
const CORNERS = [
  { grip: "nw", right: -1, down: -1, cursor: "cursor-nwse-resize" },
  { grip: "ne", right: 1, down: -1, cursor: "cursor-nesw-resize" },
  { grip: "sw", right: -1, down: 1, cursor: "cursor-nesw-resize" },
  { grip: "se", right: 1, down: 1, cursor: "cursor-nwse-resize" },
] as const;

// Lets every mark that has changed come from where it was, and a new one fade
// in.
function slide(svg: SVGSVGElement, before: AvatarRig, after: AvatarRig) {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  for (const { part } of listParts(after)) {
    const now = ovalOf(after, part);
    const was = ovalOf(before, part);
    const mark = svg.querySelector(`[data-part="${partKey(part)}"]`);
    if (!now || !mark) continue;
    const [wide, high] = was ? [was.rx / now.rx, was.ry / now.ry] : [1, 1];
    const right = was ? (was.cx - now.cx * wide) * 100 : 0;
    const down = was ? (was.cy - now.cy * high) * 100 : 0;
    mark.animate(
      was
        ? {
            transform: [
              `translate(${right}px, ${down}px) scale(${wide}, ${high})`,
              "none",
            ],
          }
        : { opacity: [0, 1] },
      { duration: 250, easing: "ease-out" },
    );
  }
}

// The marks on an avatar's picture, laid over it: a named shape per part, an
// oval or its exact outline, which drags to move. The edge of the selected one
// can be pulled anywhere, with dots to show it; its corners change its size
// and, if it sways, a diamond marks where it is attached.
export function AvatarRigOverlay({
  rig,
  selected,
  zoom,
  improved,
  faint,
  onSelect,
  onDragStart,
  onChange,
}: AvatarRigOverlayProps) {
  const ref = useRef<SVGSVGElement>(null);
  const drag = useRef<Drag | null>(null);
  // The dots stay on the same points of the edge while one is pulled, and the
  // next ones are laid out from where that one was let go.
  const [pulled, setPulled] = useState<OutlineGrip[] | null>(null);
  const [last, setLast] = useState<{ x: number; y: number } | null>(null);

  const shown = useRef({ rig, improved });
  useLayoutEffect(() => {
    const { rig: before, improved: times } = shown.current;
    shown.current = { rig, improved };
    if (times !== improved && ref.current) slide(ref.current, before, rig);
  }, [rig, improved]);

  const oval = selected && ovalOf(rig, selected);
  const edge =
    oval &&
    (pulled && oval.outline
      ? oval.outline
      : evenOutline(oval.outline ?? [ovalRing(oval)], last));
  const dots = edge && (pulled ?? gripsOf(edge, APART / zoom));

  const hold = (event: PointerEvent, part: RigPart, grip: Drag["grip"]) => {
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
  };
  const grab = (part: RigPart, grip: RigGrip) => (event: PointerEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (!event.isPrimary) return;
    hold(event, part, grip);
    onSelect(part);
  };
  // Takes hold of the edge at the dot nearest to the pointer or, between two
  // of them, right where it is.
  const pull = (event: PointerEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const box = ref.current?.getBoundingClientRect();
    if (!event.isPrimary || !box?.width || !selected || !edge || !dots) return;
    const x = (event.clientX - box.left) / box.width;
    const y = (event.clientY - box.top) / box.height;
    const away = ({ ring, point }: OutlineGrip) =>
      Math.hypot(edge[ring]![point * 2]! - x, edge[ring]![point * 2 + 1]! - y);
    const dot = dots.reduce((near, next) =>
      away(next) < away(near) ? next : near,
    );
    const grip = away(dot) < (0.3 * APART) / zoom ? dot : gripNear(edge, x, y);
    hold(event, selected, { ...grip, outline: edge });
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
      if (typeof held.grip !== "string") setPulled(dots);
    }
    if (typeof held.grip === "string") {
      onChange(fitRig(dragPart(held.rig, held.part, held.grip, dx, dy)));
      return;
    }
    const { outline } = held.grip;
    const reach = (FOLLOWS * APART) / zoom;
    const next = pullOutline(outline, held.grip, dx, dy, reach);
    onChange(setOutline(held.rig, held.part, next, false));
  };
  const drop = (event: PointerEvent) => {
    const held = drag.current;
    if (held?.pointer !== event.pointerId) return;
    drag.current = null;
    setPulled(null);
    if (held.moved && typeof held.grip !== "string" && edge) {
      const { ring, point } = held.grip;
      const x = edge[ring]?.[point * 2];
      const y = edge[ring]?.[point * 2 + 1];
      if (x !== undefined && y !== undefined) setLast({ x, y });
    }
  };

  // The arrow keys move the part a pixel at a time, or with Shift change its
  // size.
  const nudge = (event: KeyboardEvent) => {
    const by = ARROWS[event.key];
    if (!by || !selected || faint) return;
    event.preventDefault();
    onDragStart();
    const grip = event.shiftKey ? "se" : "move";
    onChange(fitRig(dragPart(rig, selected, grip, by[0], by[1])));
  };

  // Small parts are drawn last, so they stay on top and easy to grab.
  const sizeOf = (part: RigPart) => {
    const { rx, ry } = ovalOf(rig, part) ?? { rx: 0, ry: 0 };
    return rx * ry;
  };
  const parts = listParts(rig).sort((a, b) => sizeOf(b.part) - sizeOf(a.part));
  const colour = selected ? colourOf(rig, selected) : "";
  // Lines keep their width on the screen: they are divided by the zoom, which
  // enlarges them with the picture. The edge is easy to take hold of, but
  // leaves the middle of a small part free to move it by.
  const grasp = oval
    ? Math.min(22, Math.max(9, 400 * zoom * Math.min(oval.rx, oval.ry) * 0.8))
    : 0;

  return (
    <>
      <svg
        ref={ref}
        tabIndex={-1}
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        className={cn(
          "absolute inset-0 size-full touch-none overflow-visible outline-none select-none",
          faint && "pointer-events-none opacity-60",
        )}
        onPointerMove={move}
        onPointerUp={drop}
        onPointerCancel={drop}
        onKeyDown={nudge}
      >
        {parts.map(({ part, label }) => {
          const oval = ovalOf(rig, part);
          if (!oval) return null;
          const colour = colourOf(rig, part);
          const on = samePart(part, selected);
          const d = outlinePath(oval.outline ?? [ovalRing(oval)], 100);
          return (
            <g key={partKey(part)} data-part={partKey(part)}>
              <title>{label}</title>
              <path
                d={d}
                fill="none"
                stroke="#000"
                strokeOpacity={0.55}
                strokeWidth={(on ? 4 : 3.5) / zoom}
                vectorEffect="non-scaling-stroke"
                pointerEvents="none"
              />
              <path
                d={d}
                fillRule="evenodd"
                fill={on ? colour : "transparent"}
                fillOpacity={on && !faint ? 0.14 : 0}
                stroke={colour}
                strokeWidth={(on ? 2 : 1.5) / zoom}
                vectorEffect="non-scaling-stroke"
                // The head is grabbed by its outline only until it is picked,
                // so a click that just misses an eye doesn't drag it away.
                pointerEvents={
                  faint
                    ? "none"
                    : part.kind === "head" && !on
                      ? "stroke"
                      : "all"
                }
                className="cursor-move"
                onPointerDown={grab(part, "move")}
              />
            </g>
          );
        })}
        {selected && oval && edge && dots && !faint && (
          <g>
            {"ax" in oval && (
              <line
                x1={oval.ax * 100}
                y1={oval.ay * 100}
                x2={oval.cx * 100}
                y2={oval.cy * 100}
                stroke={colour}
                strokeWidth={1.5 / zoom}
                strokeDasharray={`${3 / zoom} ${3 / zoom}`}
                vectorEffect="non-scaling-stroke"
                pointerEvents="none"
              />
            )}
            <path
              data-edge
              d={outlinePath(edge, 100)}
              fill="none"
              stroke="transparent"
              strokeWidth={grasp / zoom}
              vectorEffect="non-scaling-stroke"
              pointerEvents="stroke"
              className="cursor-grab active:cursor-grabbing"
              onPointerDown={pull}
            >
              <title>Pull the edge to where it belongs</title>
            </path>
            {dots.map(({ ring, point }) => (
              <circle
                key={`${ring}-${point}`}
                data-dot
                cx={(edge[ring]?.[point * 2] ?? 0) * 100}
                cy={(edge[ring]?.[point * 2 + 1] ?? 0) * 100}
                r={0.95 / zoom}
                fill="#fff"
                stroke="#000"
                strokeWidth={1 / zoom}
                vectorEffect="non-scaling-stroke"
                pointerEvents="none"
              />
            ))}
            {CORNERS.map(({ grip, right, down, cursor }) => {
              const x = (oval.cx + right * oval.rx) * 100 + (right * 2) / zoom;
              const y = (oval.cy + down * oval.ry) * 100 + (down * 2) / zoom;
              const half = 1.1 / zoom;
              return (
                <g
                  key={grip}
                  data-corner={grip}
                  className={cursor}
                  onPointerDown={grab(selected, grip)}
                >
                  <title>Change its size</title>
                  <rect
                    x={x - 2.4 * half}
                    y={y - 2.4 * half}
                    width={4.8 * half}
                    height={4.8 * half}
                    fill="transparent"
                  />
                  <rect
                    x={x - half}
                    y={y - half}
                    width={2 * half}
                    height={2 * half}
                    fill={colour}
                    stroke="#000"
                    strokeWidth={1 / zoom}
                    vectorEffect="non-scaling-stroke"
                  />
                </g>
              );
            })}
            {"ax" in oval && (
              <path
                d={`M${oval.ax * 100} ${oval.ay * 100 - 2.4 / zoom}l${2.4 / zoom} ${2.4 / zoom}l${-2.4 / zoom} ${2.4 / zoom}l${-2.4 / zoom} ${-2.4 / zoom}Z`}
                data-anchor
                fill={colour}
                stroke="#000"
                strokeWidth={1 / zoom}
                vectorEffect="non-scaling-stroke"
                className="cursor-crosshair"
                onPointerDown={grab(selected, "anchor")}
              >
                <title>Where it is attached</title>
              </path>
            )}
          </g>
        )}
      </svg>
      {parts.map(({ part, label }) => {
        const oval = ovalOf(rig, part);
        if (!oval || faint || zoom > 1) return null;
        const on = samePart(part, selected);
        return (
          <span
            key={partKey(part)}
            aria-hidden="true"
            className={cn(
              "pointer-events-none absolute -translate-x-1/2 -translate-y-full rounded px-1 text-[10px] leading-4 font-medium whitespace-nowrap text-black",
              on ? "opacity-100" : "opacity-85",
            )}
            style={{
              left: `${oval.cx * 100}%`,
              // Kept inside the picture when the part touches its top, and
              // clear of the dots of the part that is picked.
              top: `max(1rem, ${(oval.cy - oval.ry) * 100 - (on ? 2.5 : 0)}%)`,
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
