"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent,
} from "react";
import { outlinePath } from "~/lib/live-avatar/outline";
import { fillOutline } from "~/lib/live-avatar/raster";
import type { AvatarRig } from "~/lib/live-avatar/rig";
import type { Picture } from "~/lib/live-avatar/snap";
import { traceMask } from "~/lib/live-avatar/trace-mask";
import { SHEET, snapPart } from "./avatar-fit";
import { colourOf, ovalOf, setOutline, type RigPart } from "./avatar-rig-parts";

export type ShapeTool = "select" | "trace" | "paint" | "erase";

// Cells along each side of the mask a shape is painted on.
const SIDE = SHEET;
// How far, in pixels on the screen, a finger may slip and still be tapping.
const TAP = 6;

interface AvatarShapeBrushProps {
  rig: AvatarRig;
  part: RigPart;
  tool: ShapeTool;
  // The brush's radius, as a fraction of the picture.
  brush: number;
  // What selecting looks for edges in; until it has loaded, selecting paints.
  picture: Picture | null;
  onChange: (rig: AvatarRig) => void;
  // The picture was tapped here instead of brushed over.
  onTap: (x: number, y: number) => void;
}

interface Point {
  x: number;
  y: number;
}

// How far a stroke goes across or down, whichever is more.
const spanOf = (points: Point[]) => {
  const xs = points.map(({ x }) => x);
  const ys = points.map(({ y }) => y);
  return Math.max(
    Math.max(...xs) - Math.min(...xs),
    Math.max(...ys) - Math.min(...ys),
  );
};

const lineOf = (points: Point[]) =>
  points.map(({ x, y }) => `${x * 100},${y * 100}`).join(" ");

// How strongly each cell of a sheet is painted, 0 to 255.
function strengthOf(context: CanvasRenderingContext2D) {
  const { data } = context.getImageData(0, 0, SIDE, SIDE);
  return Uint8Array.from({ length: SIDE * SIDE }, (_, i) => data[i * 4 + 3]!);
}

// The sheet over an avatar's picture that one part's exact shape is drawn on:
// by brushing over it and letting it snap to its real edge, by tracing around
// it in one go, or by painting it in and rubbing it out.
export function AvatarShapeBrush({
  rig,
  part,
  tool,
  brush,
  picture,
  onChange,
  onTap,
}: AvatarShapeBrushProps) {
  const sheet = useRef<HTMLCanvasElement>(null);
  const stroke = useRef<Point[] | null>(null);
  // Which finger or mouse is drawing.
  const pointer = useRef<number | null>(null);
  const [line, setLine] = useState("");
  const [cursor, setCursor] = useState<Point | null>(null);
  const oval = ovalOf(rig, part);
  const colour = colourOf(rig, part);

  // Fills in the part on the sheet as it is now.
  const show = useCallback(() => {
    const context = sheet.current?.getContext("2d");
    if (!context || !oval) return;
    context.globalCompositeOperation = "source-over";
    context.clearRect(0, 0, SIDE, SIDE);
    context.fillStyle = colour;
    if (oval.outline) {
      context.fill(new Path2D(outlinePath(oval.outline, SIDE)), "evenodd");
      return;
    }
    context.beginPath();
    context.ellipse(
      oval.cx * SIDE,
      oval.cy * SIDE,
      oval.rx * SIDE,
      oval.ry * SIDE,
      0,
      0,
      Math.PI * 2,
    );
    context.fill();
  }, [oval, colour]);
  useEffect(show, [show]);

  const pointsOf = (event: PointerEvent): Point[] => {
    const box = sheet.current?.getBoundingClientRect();
    if (!box?.width) return [];
    const all = event.nativeEvent.getCoalescedEvents?.() ?? [];
    return (all.length > 0 ? all : [event.nativeEvent]).map((at) => ({
      x: Math.min(1, Math.max(0, (at.clientX - box.left) / box.width)),
      y: Math.min(1, Math.max(0, (at.clientY - box.top) / box.height)),
    }));
  };

  const run = (context: CanvasRenderingContext2D, points: Point[]) => {
    context.lineWidth = brush * 2 * SIDE;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.beginPath();
    context.moveTo(points[0]!.x * SIDE, points[0]!.y * SIDE);
    for (const { x, y } of points) context.lineTo(x * SIDE, y * SIDE);
    context.stroke();
  };

  const dab = (points: Point[]) => {
    const context = sheet.current?.getContext("2d");
    if (!context || points.length === 0) return;
    context.globalCompositeOperation =
      tool === "erase" ? "destination-out" : "source-over";
    context.strokeStyle = colour;
    run(context, points);
  };

  // Puts the piece that was brushed over on the sheet, out to its real edge.
  // It joins the shape that is there if the stroke touched it, and takes its
  // place if not, if that is still a plain oval, or if it was too big: the
  // piece lies all inside it.
  const select = (context: CanvasRenderingContext2D, points: Point[]) => {
    const stroke = document.createElement("canvas");
    stroke.width = SIDE;
    stroke.height = SIDE;
    const other = stroke.getContext("2d");
    if (!other) return false;
    run(other, points);
    const brushed = strengthOf(other);
    const before = strengthOf(context);
    const found =
      picture &&
      snapPart(
        rig,
        part,
        picture,
        { mask: brushed.map((on) => (on > 127 ? 1 : 0)), side: SIDE },
        brush * 3,
      );
    let area = 0;
    let held = 0;
    if (found) {
      fillOutline(found.outline, SIDE).forEach((cover, i) => {
        area += cover;
        if (before[i]! > 127) held += cover;
      });
    }
    const joins =
      !!oval?.outline &&
      !(found && held >= 0.95 * area) &&
      brushed.some((on, i) => on > 127 && before[i]! > 127);
    context.globalCompositeOperation = "source-over";
    if (!joins) context.clearRect(0, 0, SIDE, SIDE);
    context.strokeStyle = colour;
    context.fillStyle = colour;
    if (found) {
      context.fill(new Path2D(outlinePath(found.outline, SIDE)), "evenodd");
    } else run(context, points);
    return !joins;
  };

  // Forgets the stroke being drawn.
  const drop = () => {
    stroke.current = null;
    setLine("");
    show();
  };

  const start = (event: PointerEvent<SVGSVGElement>) => {
    // A second finger makes it a pinch, not a stroke.
    if (!event.isPrimary) return drop();
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    // Out of the name being typed, so undo is about the shape.
    event.currentTarget.focus({ preventScroll: true });
    pointer.current = event.pointerId;
    const points = pointsOf(event);
    stroke.current = points;
    if (tool === "paint" || tool === "erase") dab(points);
    else setLine(lineOf(points));
  };

  const move = (event: PointerEvent) => {
    if (stroke.current && event.pointerId !== pointer.current) return;
    const points = pointsOf(event);
    const last = points.at(-1);
    if (last) setCursor(last);
    const drawn = stroke.current;
    if (!drawn) return;
    if (tool === "paint" || tool === "erase") {
      dab([...drawn.slice(-1), ...points]);
    }
    drawn.push(...points);
    if (tool === "trace" || tool === "select") setLine(lineOf(drawn));
  };

  // Fills in the loop that was drawn, its corners rounded off so an unsteady
  // hand doesn't show. False when it was only a tap.
  const closeLoop = (context: CanvasRenderingContext2D, loop: Point[]) => {
    if (loop.length < 4 || spanOf(loop) < 0.012) return false;
    context.globalCompositeOperation = "source-over";
    context.clearRect(0, 0, SIDE, SIDE);
    context.fillStyle = colour;
    context.beginPath();
    loop.forEach((point, i) => {
      const next = loop[(i + 1) % loop.length]!;
      const x = ((point.x + next.x) / 2) * SIDE;
      const y = ((point.y + next.y) / 2) * SIDE;
      if (i === 0) context.moveTo(x, y);
      else context.quadraticCurveTo(point.x * SIDE, point.y * SIDE, x, y);
    });
    context.closePath();
    context.fill();
    return true;
  };

  const finish = (event: PointerEvent) => {
    if (event.pointerId !== pointer.current) return;
    const drawn = stroke.current;
    stroke.current = null;
    setLine("");
    const context = sheet.current?.getContext("2d");
    if (!drawn?.length || !context) return;
    const across = sheet.current?.getBoundingClientRect().width ?? 0;
    if (tool === "select" && spanOf(drawn) * across < TAP) {
      onTap(drawn[0]!.x, drawn[0]!.y);
      return;
    }
    let fresh = tool === "trace";
    if (tool === "trace" && !closeLoop(context, drawn)) return;
    if (tool === "select") fresh = select(context, drawn);
    const outline = traceMask(strengthOf(context), SIDE);
    // Rubbed out completely: the part comes back as it was.
    if (outline) onChange(setOutline(rig, part, outline, fresh));
    else show();
  };

  return (
    <>
      <canvas
        ref={sheet}
        width={SIDE}
        height={SIDE}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 size-full opacity-40"
      />
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        role="application"
        aria-label="Draw the exact shape of this part"
        tabIndex={-1}
        className="absolute inset-0 size-full cursor-crosshair touch-none outline-none select-none"
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={finish}
        onPointerCancel={drop}
        onPointerLeave={() => setCursor(null)}
      >
        {line && tool === "select" && (
          <polyline
            points={line}
            fill="none"
            stroke={colour}
            strokeOpacity={0.6}
            strokeWidth={brush * 200}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
        {line && tool === "trace" && (
          <>
            <polygon
              points={line}
              fill={colour}
              fillOpacity={0.2}
              stroke="#000"
              strokeOpacity={0.6}
              strokeWidth={4}
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
            <polyline
              points={line}
              fill="none"
              stroke={colour}
              strokeWidth={2}
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          </>
        )}
        {tool !== "trace" && cursor && (
          <>
            <circle
              cx={cursor.x * 100}
              cy={cursor.y * 100}
              r={brush * 100}
              fill="none"
              stroke="#000"
              strokeWidth={3}
              strokeOpacity={0.6}
              vectorEffect="non-scaling-stroke"
            />
            <circle
              cx={cursor.x * 100}
              cy={cursor.y * 100}
              r={brush * 100}
              fill="none"
              stroke="#fff"
              strokeWidth={1.5}
              strokeDasharray={tool === "erase" ? "4 3" : undefined}
              vectorEffect="non-scaling-stroke"
            />
          </>
        )}
      </svg>
    </>
  );
}
