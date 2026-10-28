"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Crosshair, Minus, Plus } from "lucide-react";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import { useIsMobile } from "~/lib/use-is-mobile";
import { prefersReducedMotion, subscribeFrame } from "./animation-loop";
import { STATUS_LONG, type OfficeBot, type Place } from "./office-model";
import { StatusDot } from "./status-dot";
import { renderWorld } from "./world-render";
import { drawStaticWorld } from "./world-tiles";
import {
  buildWorld,
  groupsOfKey,
  layoutKeyOf,
  TILE,
  type Dir,
  type TeamGroup,
} from "./world-layout";
import { WorldSim } from "./world-sim";

const KEYS: Record<string, Dir> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
  w: "up",
  s: "down",
  a: "left",
  d: "right",
  W: "up",
  S: "down",
  A: "left",
  D: "right",
};
const TALK_KEYS = new Set(["Enter", " ", "x", "X"]);
const ZOOMS = [1, 1.5, 2] as const;
const PHONE_MIN_SCALE = 1.35;
const EDGE = 80;
const DRAG_THRESHOLD = 5;

function groupBots(bots: OfficeBot[]): TeamGroup[] {
  const groups = new Map<string, TeamGroup>();
  for (const bot of bots) {
    const group = groups.get(bot.team) ?? {
      team: bot.team,
      source: bot.source,
      members: [],
    };
    group.members.push({
      id: bot.id,
      kind:
        bot.kind === "schedule"
          ? "cabinet"
          : bot.kind === "source"
            ? "rack"
            : "desk",
    });
    groups.set(bot.team, group);
  }
  return [...groups.values()];
}

function uiFont(): string {
  const value = getComputedStyle(document.documentElement)
    .getPropertyValue("--font-sans")
    .trim();
  return value ? `${value}, system-ui, sans-serif` : "system-ui, sans-serif";
}

// The office as a walkable 16-bit map, Gather style: every agent is an
// avatar in its team's room or out on a break, scheduled tasks are file
// cabinets, sources are data racks, and "You" can walk up to anything.
export function OfficeWorld({
  bots,
  selectedId,
  onSelect,
  isHidden,
  onPlaces,
}: {
  bots: OfficeBot[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  isHidden: (bot: OfficeBot) => boolean;
  onPlaces: (places: Map<string, Place>) => void;
}) {
  const isMobile = useIsMobile();
  const scrollRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const view = useRef<{
    s: number;
    dpr: number;
    css: number;
    layer: HTMLCanvasElement;
  } | null>(null);
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const scrolledOnce = useRef(false);
  const [fitScale, setFitScale] = useState(0);
  const [zoomIndex, setZoomIndex] = useState(0);
  const [font, setFont] = useState("system-ui, sans-serif");
  const latest = useRef({
    bots: new Map<string, OfficeBot>(),
    selectedId,
    isHidden,
    onPlaces,
    hoverId: null as string | null,
  });

  const layoutKey = layoutKeyOf(groupBots(bots));
  const world = useMemo(() => buildWorld(groupsOfKey(layoutKey)), [layoutKey]);
  const sim = useMemo(() => new WorldSim(world), [world]);
  const zoom = ZOOMS[zoomIndex] ?? 1;
  const cssScale = fitScale * zoom;
  const zoomed = zoomIndex > 0;

  useLayoutEffect(() => {
    latest.current.bots = new Map(bots.map((b) => [b.id, b]));
    latest.current.selectedId = selectedId;
    latest.current.isHidden = isHidden;
    latest.current.onPlaces = onPlaces;
  });

  useEffect(() => {
    let frame = 0;
    sim.onPlaces = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() =>
        latest.current.onPlaces(sim.places()),
      );
    };
    return () => {
      sim.onPlaces = null;
      cancelAnimationFrame(frame);
    };
  }, [sim]);

  useEffect(() => {
    sim.motion = !prefersReducedMotion();
    sim.sync(bots, performance.timeOrigin + performance.now());
  }, [sim, bots]);

  useEffect(() => {
    setFont(uiFont());
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const mapWidth = world.cols * TILE;
    const measure = () => {
      const width = el.clientWidth;
      const fit = width / mapWidth;
      setFitScale(width < 640 ? Math.max(fit, PHONE_MIN_SCALE) : fit);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [world]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !cssScale) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const s = cssScale * dpr;
    const width = Math.round(world.cols * TILE * s);
    const height = Math.round(world.rows * TILE * s);
    canvas.width = width;
    canvas.height = height;
    canvas.style.width = `${width / dpr}px`;
    canvas.style.height = `${height / dpr}px`;
    const layer = document.createElement("canvas");
    layer.width = width;
    layer.height = height;
    const ctx = layer.getContext("2d");
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;
    drawStaticWorld(ctx, world, s);
    view.current = { s, dpr, css: cssScale, layer };
    // A narrow frame opens on the first room, not the empty hallway spine.
    const scroller = scrollRef.current;
    if (
      scroller &&
      !scrolledOnce.current &&
      scroller.scrollWidth > scroller.clientWidth
    ) {
      scrolledOnce.current = true;
      scroller.scrollLeft =
        (world.rooms.find((r) => r.kind === "team")?.x ?? 0) * TILE * cssScale -
        8;
    }
  }, [world, cssScale]);

  const centerOn = (x: number, y: number, smooth: boolean) => {
    const scroller = scrollRef.current;
    const v = view.current;
    if (!scroller || !v) return;
    const left = x * v.css - scroller.clientWidth / 2;
    const top = y * v.css - scroller.clientHeight / 2;
    scroller.scrollTo({
      left,
      top,
      behavior: smooth ? "smooth" : "auto",
    });
    if (scroller.scrollHeight <= scroller.clientHeight) {
      const canvas = canvasRef.current;
      const main = document.getElementById("main-content");
      if (!canvas || !main) return;
      const target =
        canvas.getBoundingClientRect().top +
        main.scrollTop -
        main.getBoundingClientRect().top +
        y * v.css -
        main.clientHeight / 2;
      main.scrollTo({ top: target, behavior: smooth ? "smooth" : "auto" });
    }
  };

  useEffect(() => {
    const reduce = prefersReducedMotion();
    let lastDraw = -Infinity;
    return subscribeFrame({
      current: (t, dt) => {
        const v = view.current;
        const canvas = canvasRef.current;
        const ctx = canvas?.getContext("2d");
        if (!v || !canvas || !ctx) return;
        sim.step(dt, performance.timeOrigin + t);
        if (reduce && t - lastDraw < 500) return;
        lastDraw = t;
        const l = latest.current;
        renderWorld(ctx, {
          world,
          sim,
          staticLayer: v.layer,
          s: v.s,
          dpr: v.dpr,
          t: reduce ? 0 : t,
          bots: l.bots,
          selectedId: l.selectedId,
          hoverId: l.hoverId,
          nearId: sim.nearestBot(),
          dim: l.isHidden,
          font,
        });
        const player = sim.player;
        if (!player.path.length || drag.current) return;
        const scroller = scrollRef.current;
        if (!scroller) return;
        const px = player.x * v.css;
        const py = player.y * v.css;
        if (scroller.scrollWidth > scroller.clientWidth) {
          if (px < scroller.scrollLeft + EDGE) scroller.scrollLeft = px - EDGE;
          else if (px > scroller.scrollLeft + scroller.clientWidth - EDGE) {
            scroller.scrollLeft = px - scroller.clientWidth + EDGE;
          }
        }
        if (scroller.scrollHeight > scroller.clientHeight) {
          if (py < scroller.scrollTop + EDGE) scroller.scrollTop = py - EDGE;
          else if (py > scroller.scrollTop + scroller.clientHeight - EDGE) {
            scroller.scrollTop = py - scroller.clientHeight + EDGE;
          }
        } else if (document.activeElement === canvas) {
          const main = document.getElementById("main-content");
          if (!main) return;
          const top = canvas.getBoundingClientRect().top + py;
          const bottom = main.getBoundingClientRect().bottom;
          if (top < EDGE) main.scrollTop -= EDGE - top;
          else if (top > bottom - EDGE) main.scrollTop += top - (bottom - EDGE);
        }
      },
    });
  }, [world, sim, font]);

  useEffect(() => {
    if (!selectedId) return;
    sim.approach(selectedId);
    const actor = sim.actors.get(selectedId);
    const station = world.stations.get(selectedId);
    const target =
      actor && !actor.hidden
        ? actor
        : station
          ? { x: (station.x + 1) * TILE, y: station.y * TILE }
          : null;
    const scroller = scrollRef.current;
    const v = view.current;
    if (!target || !scroller || !v) return;
    const px = target.x * v.css;
    const py = target.y * v.css;
    const offX =
      px < scroller.scrollLeft ||
      px > scroller.scrollLeft + scroller.clientWidth;
    const offY =
      scroller.scrollHeight > scroller.clientHeight &&
      (py < scroller.scrollTop ||
        py > scroller.scrollTop + scroller.clientHeight);
    if (offX || offY) centerOn(target.x, target.y, true);
  }, [selectedId, sim, world]);

  const toWorld = (clientX: number, clientY: number) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect?.width) return null;
    return {
      x: ((clientX - rect.left) / rect.width) * world.cols * TILE,
      y: ((clientY - rect.top) / rect.height) * world.rows * TILE,
    };
  };

  const setZoom = (index: number) => {
    const next = Math.max(0, Math.min(ZOOMS.length - 1, index));
    if (next === zoomIndex) return;
    setZoomIndex(next);
    const player = sim.player;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => centerOn(player.x, player.y, false)),
    );
  };

  const legend: OfficeBot["status"][] = [
    "working",
    "waiting",
    "blocked",
    "idle",
  ];

  return (
    <div className="bg-card flex flex-col overflow-hidden rounded-2xl border">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-3 py-2">
        <ul className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          {legend.map((status) => (
            <li key={status} className="flex items-center gap-1.5">
              <StatusDot status={status} />
              {STATUS_LONG[status]}
            </li>
          ))}
          <li className="hidden items-center gap-1.5 sm:flex">
            <span
              aria-hidden
              className="inline-block h-3 w-2.5 rounded-[2px] border border-current opacity-70"
            />
            Cabinet = scheduled task
          </li>
          <li className="hidden items-center gap-1.5 sm:flex">
            <span
              aria-hidden
              className="inline-block h-3 w-2.5 rounded-[2px] bg-current opacity-70"
            />
            Rack = source
          </li>
        </ul>
        <div className="ml-auto flex items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            className="h-8 gap-1.5 px-2"
            onClick={() => centerOn(sim.player.x, sim.player.y, true)}
          >
            <Crosshair className="size-4" />
            <span className="hidden sm:inline">Find me</span>
          </Button>
          <div className="bg-muted flex items-center rounded-lg p-0.5">
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              aria-label="Zoom out"
              disabled={zoomIndex === 0}
              onClick={() => setZoom(zoomIndex - 1)}
            >
              <Minus className="size-4" />
            </Button>
            <span className="w-10 text-center text-xs tabular-nums">
              {zoomed ? `${zoom}×` : "Fit"}
            </span>
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              aria-label="Zoom in"
              disabled={zoomIndex === ZOOMS.length - 1}
              onClick={() => setZoom(zoomIndex + 1)}
            >
              <Plus className="size-4" />
            </Button>
          </div>
        </div>
      </div>

      <div
        ref={scrollRef}
        className={cn(
          "overscroll-contain",
          zoomed || isMobile
            ? "overflow-auto"
            : "overflow-x-auto overflow-y-hidden",
        )}
        style={{
          background: "#4d4570",
          maxHeight: zoomed || isMobile ? "min(72dvh, 820px)" : undefined,
        }}
      >
        <canvas
          ref={canvasRef}
          tabIndex={0}
          role="application"
          aria-label="Office map. Use the arrow keys or W A S D to walk, Enter to open the bot next to you."
          className="focus-visible:ring-ring block touch-pan-x touch-pan-y outline-none [image-rendering:pixelated] focus-visible:ring-2 focus-visible:ring-inset"
          onPointerDown={(e) => {
            if (e.pointerType !== "mouse" || e.button !== 0) return;
            drag.current = { x: e.clientX, y: e.clientY, moved: false };
          }}
          onPointerMove={(e) => {
            if (e.pointerType !== "mouse") return;
            const d = drag.current;
            const scroller = scrollRef.current;
            if (d && scroller && e.buttons === 1) {
              const dx = e.clientX - d.x;
              const dy = e.clientY - d.y;
              if (!d.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
              d.moved = true;
              scroller.scrollLeft -= dx;
              scroller.scrollTop -= dy;
              d.x = e.clientX;
              d.y = e.clientY;
              e.currentTarget.style.cursor = "grabbing";
              return;
            }
            const point = toWorld(e.clientX, e.clientY);
            const hit = point ? sim.hitTest(point.x, point.y) : null;
            latest.current.hoverId = hit;
            e.currentTarget.style.cursor = hit ? "pointer" : "default";
          }}
          onPointerUp={(e) => {
            const d = drag.current;
            drag.current = null;
            e.currentTarget.style.cursor = "default";
            if (d?.moved) return;
            canvasRef.current?.focus({ preventScroll: true });
            const point = toWorld(e.clientX, e.clientY);
            if (!point) return;
            const hit = sim.hitTest(point.x, point.y);
            if (hit) onSelect(hit);
            else {
              sim.walkPlayerTo({
                x: Math.floor(point.x / TILE),
                y: Math.floor(point.y / TILE),
              });
            }
          }}
          onPointerLeave={() => {
            latest.current.hoverId = null;
            drag.current = null;
          }}
          onKeyDown={(e) => {
            const dir = KEYS[e.key];
            if (dir) {
              e.preventDefault();
              if (e.repeat) sim.held = dir;
              else sim.press(dir);
              return;
            }
            if (TALK_KEYS.has(e.key)) {
              const near = sim.nearestBot();
              if (near) {
                e.preventDefault();
                onSelect(near);
              }
            }
          }}
          onKeyUp={(e) => {
            const dir = KEYS[e.key];
            if (dir && sim.held === dir) sim.held = null;
          }}
          onBlur={() => {
            sim.held = null;
          }}
        />
      </div>

      <p className="text-muted-foreground border-t px-3 py-2 text-xs">
        <span className="hidden sm:inline">
          Click the map, then walk with the arrow keys or WASD. Drag to pan.
          Walk up to anyone and press Enter, or click a bot, cabinet or rack to
          open it.
        </span>
        <span className="sm:hidden">
          Tap a bot, cabinet or rack to open it. Tap the floor to walk there;
          drag to pan.
        </span>
      </p>
      <ul className="sr-only">
        {bots.map((bot) => (
          <li key={bot.id}>
            <button type="button" onClick={() => onSelect(bot.id)}>
              {bot.name}, {bot.team}, {STATUS_LONG[bot.status]}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
