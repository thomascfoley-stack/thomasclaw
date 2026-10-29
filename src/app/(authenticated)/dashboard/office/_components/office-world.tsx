"use client";

import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Crosshair, Minus, Plus } from "lucide-react";
import { Button } from "~/components/ui/button";
import dayjs from "~/lib/dayjs";
import { useIsMobile } from "~/lib/use-is-mobile";
import { prefersReducedMotion, subscribeFrame } from "./animation-loop";
import { OfficeLegend } from "./office-legend";
import {
  STATUS_LED,
  STATUS_LONG,
  WHERE,
  type OfficeBot,
  type Place,
} from "./office-model";
import { renderWorld, type ReplayLine } from "./world-render";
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
const ZOOMS = [1, 1.5, 2, 3] as const;
const PHONE_MIN_SCALE = 1.35;
const EDGE = 80;
const DRAG_THRESHOLD = 5;
const TIP_W = 224;
const HEAR_RANGE = 46;
const HINT_KEY = "office:hint-seen";
const TIP_H = 96;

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

function isNight(): boolean {
  const hour = dayjs().hour();
  return hour < 7 || hour >= 19;
}

type Tip = { id: string; x: number; y: number };

// The office as a walkable 16-bit map, Gather style: every agent is an
// avatar in its team's room or out on a break, scheduled tasks are file
// cabinets, sources are data racks, and "You" can walk up to anything.
// The whole office fits the frame; zoom in to walk around.
export function OfficeWorld({
  bots,
  places,
  selectedId,
  onSelect,
  isHidden,
  onPlaces,
  toolbarStart,
  toolbarEnd,
  freeTime,
  replay,
  plaques,
}: {
  bots: OfficeBot[];
  places: Map<string, Place>;
  selectedId: string | null;
  onSelect: (id: string) => void;
  isHidden: (bot: OfficeBot) => boolean;
  onPlaces: (places: Map<string, Place>) => void;
  toolbarStart?: ReactNode;
  toolbarEnd?: ReactNode;
  // 4 to 6 AM, a night running now, or a replay: everyone is out back.
  freeTime: boolean;
  // Lines to play over the speakers; live plays the newest as they land.
  replay: { lines: ReplayLine[]; live: boolean } | null;
  // Bot ids the viewer seated in a space (a plaque by their name tag).
  plaques?: Set<string>;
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
  const openedOnPlayer = useRef(false);
  const [frame, setFrame] = useState({ w: 0, h: 0, max: 0 });
  const [zoomIndex, setZoomIndex] = useState(0);
  const [font, setFont] = useState("system-ui, sans-serif");
  const [night, setNight] = useState(false);
  const [tip, setTip] = useState<Tip | null>(null);
  const [hint, setHint] = useState(false);
  const latest = useRef({
    bots: new Map<string, OfficeBot>(),
    selectedId,
    isHidden,
    onPlaces,
    hoverId: null as string | null,
    plaques: new Set<string>(),
  });

  const layoutKey = layoutKeyOf(groupBots(bots));
  const world = useMemo(() => buildWorld(groupsOfKey(layoutKey)), [layoutKey]);
  const sim = useMemo(() => new WorldSim(world), [world]);
  const mapW = world.cols * TILE;
  const mapH = world.rows * TILE;
  const fitScale = frame.w
    ? frame.w < 640
      ? Math.max(frame.w / mapW, PHONE_MIN_SCALE)
      : Math.min(frame.w / mapW, frame.h / mapH)
    : 0;
  const zoom = ZOOMS[zoomIndex] ?? 1;
  const cssScale = fitScale * zoom;
  const zoomed = zoomIndex > 0;

  useLayoutEffect(() => {
    latest.current.bots = new Map(bots.map((b) => [b.id, b]));
    latest.current.selectedId = selectedId;
    latest.current.isHidden = isHidden;
    latest.current.onPlaces = onPlaces;
    latest.current.plaques = plaques ?? new Set();
  });

  useEffect(() => {
    let raf = 0;
    sim.onPlaces = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => latest.current.onPlaces(sim.places()));
    };
    return () => {
      sim.onPlaces = null;
      cancelAnimationFrame(raf);
    };
  }, [sim]);

  useEffect(() => {
    sim.motion = !prefersReducedMotion();
    sim.freeTime = freeTime;
    sim.sync(bots, performance.timeOrigin + performance.now());
  }, [sim, bots, freeTime]);

  const replayRef = useRef<{
    lines: ReplayLine[];
    live: boolean;
    startedAt: number;
  } | null>(null);
  const replayKey = replay
    ? `${replay.live ? "live" : "replay"}:${replay.lines.length}`
    : "";
  useEffect(() => {
    if (!replay) {
      replayRef.current = null;
      return;
    }
    // A live night keeps its clock; only a fresh replay restarts it.
    const keep =
      replay.live && replayRef.current?.live
        ? replayRef.current.startedAt
        : performance.now();
    replayRef.current = { ...replay, startedAt: keep };
    // replayKey covers what changes; replay itself is a new object each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replayKey]);

  useEffect(() => {
    try {
      setHint(!localStorage.getItem(HINT_KEY));
    } catch {
      setHint(false);
    }
    setFont(uiFont());
    setNight(isNight());
    const id = window.setInterval(() => setNight(isNight()), 10 * 60 * 1000);
    return () => window.clearInterval(id);
  }, []);

  // The frame is as tall as the window allows, or shorter when the map
  // fits its width first, so no dead band shows under the office.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => {
      const max = Math.max(460, Math.min(880, window.innerHeight - 330));
      const w = el.clientWidth;
      const fitH = w >= 640 ? Math.min(max, (w / mapW) * mapH) : 0;
      setFrame({ w, h: fitH || max, max });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [mapW, mapH]);

  const centerOn = (x: number, y: number, smooth: boolean) => {
    const scroller = scrollRef.current;
    const v = view.current;
    if (!scroller || !v) return;
    scroller.scrollTo({
      left: x * v.css - scroller.clientWidth / 2,
      top: y * v.css - scroller.clientHeight / 2,
      behavior: smooth ? "smooth" : "auto",
    });
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !cssScale) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const s = cssScale * dpr;
    const width = Math.round(mapW * s);
    const height = Math.round(mapH * s);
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
    drawStaticWorld(ctx, world, s, night);
    view.current = { s, dpr, css: cssScale, layer };
    // A frame the map overflows opens on "You" in the lobby.
    const scroller = scrollRef.current;
    if (
      scroller &&
      !openedOnPlayer.current &&
      (scroller.scrollWidth > scroller.clientWidth ||
        scroller.scrollHeight > scroller.clientHeight)
    ) {
      openedOnPlayer.current = true;
      centerOn(sim.player.x, sim.player.y, false);
    }
  }, [world, sim, cssScale, night, mapW, mapH]);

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
          speaking: sim.motion ? sim.nearby(HEAR_RANGE, 3) : [],
          replay: replayRef.current,
          plaques: latest.current.plaques,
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
      scroller.scrollWidth > scroller.clientWidth &&
      (px < scroller.scrollLeft ||
        px > scroller.scrollLeft + scroller.clientWidth);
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
      x: ((clientX - rect.left) / rect.width) * mapW,
      y: ((clientY - rect.top) / rect.height) * mapH,
    };
  };

  const setZoom = (index: number) => {
    const next = Math.max(0, Math.min(ZOOMS.length - 1, index));
    if (next === zoomIndex) return;
    setZoomIndex(next);
    setTip(null);
    const player = sim.player;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => centerOn(player.x, player.y, false)),
    );
  };

  const showTip = (id: string | null) => {
    if (!id) {
      setTip(null);
      return;
    }
    const scroller = scrollRef.current;
    const canvas = canvasRef.current;
    const v = view.current;
    if (!scroller || !canvas || !v) return;
    const actor = sim.actors.get(id);
    const station = world.stations.get(id);
    const at =
      actor && !actor.hidden
        ? { x: actor.x, y: actor.y - 22 }
        : station
          ? { x: (station.x + 1) * TILE, y: station.y * TILE - 16 }
          : null;
    if (!at) return;
    const cr = canvas.getBoundingClientRect();
    const sr = scroller.getBoundingClientRect();
    // Keep the card inside the frame: clamp sideways, and flip below the
    // avatar when there is no room above it.
    const half = TIP_W / 2 + 6;
    const vx = Math.min(
      Math.max(cr.left - sr.left + at.x * v.css, half),
      scroller.clientWidth - half,
    );
    const vy = cr.top - sr.top + at.y * v.css;
    const below = vy < TIP_H + 8;
    setTip({
      id,
      x: vx + scroller.scrollLeft,
      y: (below ? vy + 44 * v.css + TIP_H : vy) + scroller.scrollTop,
    });
  };

  const tipBot = tip ? latest.current.bots.get(tip.id) : undefined;

  return (
    <div className="bg-card flex flex-col overflow-hidden rounded-2xl border">
      <div className="flex items-center gap-2 border-b py-2 pr-2 pl-3">
        <div className="min-w-0 flex-1">{toolbarStart}</div>
        <div className="flex shrink-0 items-center gap-1">
          {toolbarEnd}
          <OfficeLegend />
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
            <span className="w-9 text-center text-xs tabular-nums">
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

      {hint && (
        <div className="bg-primary/10 flex items-center gap-3 border-b px-3 py-2 text-xs">
          <span className="min-w-0 flex-1">
            <span className="font-medium">
              Walk up to anyone and they tell you what they&apos;re on.
            </span>{" "}
            <span className="text-muted-foreground">
              {isMobile
                ? "Tap the floor to walk, tap a bot to open it."
                : "Click the map, then arrow keys or WASD to walk; Enter opens whoever is next to you."}
            </span>
          </span>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 shrink-0 px-2"
            onClick={() => {
              setHint(false);
              try {
                localStorage.setItem(HINT_KEY, "1");
              } catch {
                // Private mode: the hint just shows again next time.
              }
            }}
          >
            Got it
          </Button>
        </div>
      )}
      <div
        ref={scrollRef}
        className="relative overflow-auto overscroll-contain"
        style={{
          background: night ? "#2a2444" : "#4d4570",
          height: isMobile
            ? "62dvh"
            : zoomed
              ? frame.max || undefined
              : frame.h || undefined,
        }}
        onWheel={(e) => {
          if (!e.ctrlKey && !e.metaKey) return;
          e.preventDefault();
          setZoom(zoomIndex + (e.deltaY < 0 ? 1 : -1));
        }}
      >
        <div
          className="flex min-h-full min-w-full"
          style={{ alignItems: "safe center", justifyContent: "safe center" }}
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
                if (tip) setTip(null);
                return;
              }
              const point = toWorld(e.clientX, e.clientY);
              const hit = point ? sim.hitTest(point.x, point.y) : null;
              if (hit !== latest.current.hoverId) {
                latest.current.hoverId = hit;
                showTip(hit);
              }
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
              setTip(null);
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
        {tip && tipBot && (
          <div
            role="tooltip"
            className="bg-popover text-popover-foreground pointer-events-none absolute z-10 w-56 -translate-x-1/2 -translate-y-full rounded-lg border p-2.5 text-xs shadow-lg"
            style={{ left: tip.x, top: tip.y }}
          >
            <div className="font-semibold break-words">{tipBot.name}</div>
            <div className="text-muted-foreground mt-0.5 flex items-center gap-1.5">
              <span
                aria-hidden
                className="size-2 shrink-0 rounded-full"
                style={{ background: STATUS_LED[tipBot.status] }}
              />
              {STATUS_LONG[tipBot.status]}
            </div>
            <div className="text-muted-foreground mt-1 line-clamp-3 leading-snug">
              {tipBot.currentTask ?? WHERE[places.get(tipBot.id) ?? "desk"]}
            </div>
            {tipBot.waitingOn.length > 0 && (
              <div className="mt-1 font-medium" style={{ color: "#8ebfff" }}>
                {tipBot.waitingOn.length} waiting on you
              </div>
            )}
          </div>
        )}
      </div>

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
