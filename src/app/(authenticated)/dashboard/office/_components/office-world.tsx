"use client";

import {
  useCallback,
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
import { BotFace } from "./bot-face";
import { FindBot } from "./find-bot";
import { groupBots } from "./group-bots";
import { OfficeLegend } from "./office-legend";
import {
  clickHint,
  STATUS_LONG,
  WHERE,
  type OfficeBot,
  type Place,
} from "./office-model";
import { ReplayBar, type ReplayView } from "./replay-bar";
import { StatusDot } from "./status-dot";
import { renderWorld, type ReplayLine } from "./world-render";
import { drawLawn, drawStaticWorld } from "./world-tiles";
import {
  buildWorld,
  groupsOfKey,
  layoutKeyOf,
  TILE,
  type Dir,
} from "./world-layout";
import { WorldSim } from "./world-sim";
import { canvasDpr, pinchZoom, replayProgress, wheelZoom } from "./world-view";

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
const TIP_H = 132;
const ZOOM_GAP_MS = 160;
const IDLE_FRAME_MS = 66;
const STILL_FRAME_MS = 500;
const LAWN_TILES = 8;
// Room left clear under the floating controls at the foot of the map.
const INSET_BOTTOM = 60;
// The shapes a building can be packed to, by the frame it is shown in.
const ASPECTS = [1.25, 1.7, 2.3] as const;

function aspectFor(w: number, h: number): number {
  if (!w || h <= 0 || w < 640) return ASPECTS[1];
  const ratio = w / h;
  return ratio < 1.45 ? ASPECTS[0] : ratio < 2 ? ASPECTS[1] : ASPECTS[2];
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

function touchSpan(touches: TouchList) {
  const a = touches.item(0);
  const b = touches.item(1);
  if (!a || !b) return null;
  return {
    distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
    x: (a.clientX + b.clientX) / 2,
    y: (a.clientY + b.clientY) / 2,
  };
}

// The office as a walkable 16-bit map, Gather style: every agent is an
// avatar in its team's room or out on a break (the user's own agents as
// their owls), scheduled tasks are file cabinets, sources are data racks,
// and "You" can walk up to anything.
// The map fills whatever frame it is given, with its controls floating over
// it; the whole office fits the frame, zoom in to walk around.
export function OfficeWorld({
  bots,
  places,
  selectedId,
  onSelect,
  onDeselect,
  isHidden,
  onPlaces,
  toolbarEnd,
  insetTop = 0,
  freeTime,
  replay,
  onStopReplay,
  plaques,
  freshIds,
  focusTeam,
}: {
  bots: OfficeBot[];
  places: Map<string, Place>;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onDeselect?: () => void;
  isHidden: (bot: OfficeBot) => boolean;
  onPlaces: (places: Map<string, Place>) => void;
  toolbarEnd?: ReactNode;
  // Height kept clear at the top for a header floating over the map.
  insetTop?: number;
  // 4 to 6 AM, a night running now, or a replay: idle bots are out back.
  freeTime: boolean;
  // Lines to play over the speakers; live plays the newest as they land.
  replay: { lines: ReplayLine[]; live: boolean } | null;
  onStopReplay?: () => void;
  // Bot ids the viewer seated in a space (a plaque by their name tag).
  plaques?: Set<string>;
  // Bots with an ask newer than the last visit: they pulse on the map.
  freshIds?: Set<string>;
  // The room chip that is on: the map pans to that room.
  focusTeam?: string;
}) {
  const isMobile = useIsMobile();
  const scrollRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const groundRef = useRef<HTMLDivElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const view = useRef<{
    s: number;
    dpr: number;
    css: number;
    layer: HTMLCanvasElement;
  } | null>(null);
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const openedOnPlayer = useRef(false);
  const zoomRef = useRef(0);
  const zoomAnchor = useRef<{
    wx: number;
    wy: number;
    vx: number;
    vy: number;
  } | null>(null);
  const gesture = useRef({ carried: 0, zoomedAt: 0, pinch: 0, pinchedAt: 0 });
  const prevSim = useRef<WorldSim | null>(null);
  const lastTeam = useRef(focusTeam);
  const [frame, setFrame] = useState({ w: 0, h: 0 });
  const [zoomIndex, setZoomIndex] = useState(0);
  const [font, setFont] = useState("system-ui, sans-serif");
  const [night, setNight] = useState(false);
  const [touch, setTouch] = useState(false);
  const [tipId, setTipId] = useState<string | null>(null);
  const [hint, setHint] = useState(false);
  const [replayView, setReplayView] = useState<ReplayView | null>(null);
  const latest = useRef({
    bots: new Map<string, OfficeBot>(),
    selectedId,
    isHidden,
    onPlaces,
    hoverId: null as string | null,
    tipId: null as string | null,
    plaques: new Set<string>(),
    fresh: new Set<string>(),
    night: false,
    touch: false,
  });

  const layoutKey = layoutKeyOf(groupBots(bots));
  const roomH = Math.max(0, frame.h - insetTop - INSET_BOTTOM);
  const aspect = aspectFor(frame.w, roomH);
  const world = useMemo(
    () => buildWorld(groupsOfKey(layoutKey), aspect),
    [layoutKey, aspect],
  );
  // A rebuilt map keeps "You" and every bot where they were standing.
  const sim = useMemo(() => {
    const next = new WorldSim(world);
    if (prevSim.current) next.adopt(prevSim.current);
    prevSim.current = next;
    return next;
  }, [world]);
  const mapW = world.cols * TILE;
  const mapH = world.rows * TILE;
  const fitScale = frame.w
    ? frame.w < 640
      ? Math.max(frame.w / mapW, PHONE_MIN_SCALE)
      : Math.min(frame.w / mapW, roomH / mapH)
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
    latest.current.fresh = freshIds ?? new Set();
    latest.current.tipId = tipId;
    latest.current.night = night;
    latest.current.touch = touch;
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

  const centerOn = useCallback((x: number, y: number, smooth: boolean) => {
    const scroller = scrollRef.current;
    const v = view.current;
    if (!scroller || !v) return;
    const canvas = canvasRef.current;
    scroller.scrollTo({
      left: (canvas?.offsetLeft ?? 0) + x * v.css - scroller.clientWidth / 2,
      top: (canvas?.offsetTop ?? 0) + y * v.css - scroller.clientHeight / 2,
      behavior: smooth && !prefersReducedMotion() ? "smooth" : "auto",
    });
  }, []);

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
      setReplayView(null);
      return;
    }
    const before = replayRef.current;
    // A live night keeps its clock; only a fresh replay restarts it.
    const keep =
      replay.live && before?.live ? before.startedAt : performance.now();
    replayRef.current = { ...replay, startedAt: keep };
    // A replay that just started is worth watching: go to the dumpster.
    const smoke = world.spots.smoke[0];
    if (smoke && before?.live !== replay.live) {
      centerOn(smoke.px.x, smoke.px.y, true);
    }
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
    setTouch(window.matchMedia("(pointer: coarse)").matches);
    const id = window.setInterval(() => setNight(isNight()), 10 * 60 * 1000);
    return () => window.clearInterval(id);
  }, []);

  // The frame is whatever its parent gives it.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => setFrame({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !cssScale) return;
    // Zoomed right in on a big office the canvas would run to tens of
    // megapixels (twice, with the cached layer): trade sharpness for it.
    const dpr = canvasDpr(mapW, mapH, cssScale, window.devicePixelRatio || 1);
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
    // The lawn carries on past the edge of the map, to the frame's own.
    const ground = groundRef.current;
    const lawn = document.createElement("canvas");
    lawn.width = lawn.height = Math.round(LAWN_TILES * TILE * s);
    const lawnCtx = lawn.getContext("2d");
    if (ground && lawnCtx) {
      drawLawn(lawnCtx, LAWN_TILES, s, night);
      ground.style.backgroundImage = `url(${lawn.toDataURL()})`;
      ground.style.backgroundSize = `${LAWN_TILES * TILE * cssScale}px`;
    }
    const scroller = scrollRef.current;
    if (!scroller) return;
    // A zoom keeps the point under the cursor (or the middle of the frame)
    // where it was.
    const anchor = zoomAnchor.current;
    zoomAnchor.current = null;
    if (anchor) {
      scroller.scrollLeft =
        canvas.offsetLeft + anchor.wx * cssScale - anchor.vx;
      scroller.scrollTop = canvas.offsetTop + anchor.wy * cssScale - anchor.vy;
      return;
    }
    // A frame the map overflows opens on "You" in the lobby.
    if (
      !openedOnPlayer.current &&
      (scroller.scrollWidth > scroller.clientWidth ||
        scroller.scrollHeight > scroller.clientHeight)
    ) {
      openedOnPlayer.current = true;
      centerOn(sim.player.x, sim.player.y, false);
    }
  }, [world, sim, cssScale, night, mapW, mapH, centerOn]);

  // Where a bot is on the map right now: its avatar, else its station.
  const spotOf = useCallback(
    (id: string) => {
      const actor = sim.actors.get(id);
      if (actor && !actor.hidden) return { x: actor.x, y: actor.y, tip: 22 };
      const station = world.stations.get(id);
      return station
        ? { x: (station.x + 1) * TILE, y: station.y * TILE, tip: 16 }
        : null;
    },
    [sim, world],
  );

  // The hover card sits over its bot, and follows one that is walking.
  // Positioned straight on the element so a walk doesn't re-render React.
  const placeTip = useCallback(
    (id: string) => {
      const el = tipRef.current;
      const scroller = scrollRef.current;
      const canvas = canvasRef.current;
      const v = view.current;
      const at = spotOf(id);
      if (!el || !scroller || !canvas || !v || !at) return;
      const cr = canvas.getBoundingClientRect();
      const sr = scroller.getBoundingClientRect();
      // Keep the card inside the frame: clamp sideways, and flip below the
      // avatar when there is no room above it.
      const half = TIP_W / 2 + 6;
      const vx = Math.min(
        Math.max(cr.left - sr.left + at.x * v.css, half),
        Math.max(half, scroller.clientWidth - half),
      );
      const vy = cr.top - sr.top + (at.y - at.tip) * v.css;
      const below = vy < TIP_H + 8;
      el.style.left = `${Math.round(vx + scroller.scrollLeft)}px`;
      el.style.top = `${Math.round(
        (below ? vy + 44 * v.css + TIP_H : vy) + scroller.scrollTop,
      )}px`;
      el.style.visibility = "visible";
    },
    [spotOf],
  );

  useLayoutEffect(() => {
    if (tipId) placeTip(tipId);
  }, [tipId, placeTip]);

  useEffect(() => {
    let lastDraw = -Infinity;
    let shown = "";
    return subscribeFrame({
      current: (t, dt) => {
        const v = view.current;
        const canvas = canvasRef.current;
        const ctx = canvas?.getContext("2d");
        if (!v || !canvas || !ctx) return;
        const now = performance.timeOrigin + t;
        sim.step(dt, now);
        const player = sim.player;
        const r = replayRef.current;
        const progress = r?.lines.length
          ? replayProgress(r.lines.length, r.live, t - r.startedAt)
          : null;
        // Full rate while something moves; a few frames a second is plenty
        // for blinking screens. Reduced motion draws only what changed.
        const walking = player.path.length > 0 || sim.held !== null;
        const gap = !sim.motion
          ? walking
            ? 0
            : STILL_FRAME_MS
          : sim.busy(now) || drag.current
            ? 0
            : IDLE_FRAME_MS;
        if (t - lastDraw < gap) return;
        lastDraw = t;
        const l = latest.current;
        if (r && progress) {
          const key = `${progress.index}:${r.lines.length}:${progress.done}:${r.live}`;
          if (key !== shown) {
            shown = key;
            setReplayView({
              index: progress.index,
              total: r.lines.length,
              speaker: r.lines[progress.index]?.speaker ?? "",
              done: progress.done,
              live: r.live,
            });
          }
        } else {
          shown = "";
        }
        renderWorld(ctx, {
          world,
          sim,
          staticLayer: v.layer,
          s: v.s,
          dpr: v.dpr,
          t,
          now,
          motion: sim.motion,
          night: l.night,
          touch: l.touch,
          fresh: l.fresh,
          bots: l.bots,
          selectedId: l.selectedId,
          hoverId: l.hoverId,
          nearId: sim.nearestBot(),
          dim: l.isHidden,
          font,
          speaking: sim.nearby(HEAR_RANGE, 3),
          replay:
            r && progress ? { lines: r.lines, index: progress.index } : null,
          plaques: l.plaques,
        });
        if (l.tipId && sim.actors.get(l.tipId)?.path.length) placeTip(l.tipId);
        if (!player.path.length || drag.current) return;
        const scroller = scrollRef.current;
        if (!scroller) return;
        const px = canvas.offsetLeft + player.x * v.css;
        const py = canvas.offsetTop + player.y * v.css;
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
  }, [world, sim, font, placeTip]);

  useEffect(() => {
    if (!selectedId) return;
    sim.approach(selectedId);
    const target = spotOf(selectedId);
    const scroller = scrollRef.current;
    const v = view.current;
    if (!target || !scroller || !v) return;
    const canvas = canvasRef.current;
    const px = (canvas?.offsetLeft ?? 0) + target.x * v.css;
    const py = (canvas?.offsetTop ?? 0) + target.y * v.css;
    const offX =
      scroller.scrollWidth > scroller.clientWidth &&
      (px < scroller.scrollLeft ||
        px > scroller.scrollLeft + scroller.clientWidth);
    const offY =
      scroller.scrollHeight > scroller.clientHeight &&
      (py < scroller.scrollTop ||
        py > scroller.scrollTop + scroller.clientHeight);
    if (offX || offY) centerOn(target.x, target.y, true);
  }, [selectedId, sim, spotOf, centerOn]);

  // Picking a room chip brings that room into view.
  useEffect(() => {
    if (focusTeam === lastTeam.current) return;
    lastTeam.current = focusTeam;
    const room = world.rooms.find(
      (r) => r.kind === "team" && r.name === focusTeam,
    );
    if (room) {
      centerOn(
        (room.x + room.w / 2) * TILE,
        (room.y + room.h / 2) * TILE,
        true,
      );
    }
  }, [focusTeam, world, centerOn]);

  const toWorld = (clientX: number, clientY: number) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect?.width) return null;
    return {
      x: ((clientX - rect.left) / rect.width) * mapW,
      y: ((clientY - rect.top) / rect.height) * mapH,
    };
  };

  // One zoom level in or out, holding still the map point under `at` (a
  // client position), or the middle of the frame for the buttons.
  const zoomTo = useCallback(
    (index: number, at?: { x: number; y: number }) => {
      const next = Math.max(0, Math.min(ZOOMS.length - 1, index));
      if (next === zoomRef.current) return;
      const scroller = scrollRef.current;
      const rect = canvasRef.current?.getBoundingClientRect();
      if (scroller && rect?.width) {
        const sr = scroller.getBoundingClientRect();
        const cx = at?.x ?? sr.left + scroller.clientWidth / 2;
        const cy = at?.y ?? sr.top + scroller.clientHeight / 2;
        zoomAnchor.current = {
          wx: ((cx - rect.left) / rect.width) * mapW,
          wy: ((cy - rect.top) / rect.height) * mapH,
          vx: cx - sr.left,
          vy: cy - sr.top,
        };
      }
      zoomRef.current = next;
      setZoomIndex(next);
      setTipId(null);
    },
    [mapW, mapH],
  );

  // Native listeners: React's wheel and touch handlers are passive, so
  // they can't stop the browser zooming the whole page along with the map.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const g = gesture.current;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const result = wheelZoom(g.carried, e.deltaY);
      g.carried = result.carried;
      if (!result.steps || e.timeStamp - g.zoomedAt < ZOOM_GAP_MS) return;
      g.zoomedAt = e.timeStamp;
      zoomTo(zoomRef.current + result.steps, { x: e.clientX, y: e.clientY });
    };
    const onTouchStart = (e: TouchEvent) => {
      g.pinch =
        e.touches.length === 2 ? (touchSpan(e.touches)?.distance ?? 0) : 0;
    };
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 2 || !g.pinch) return;
      if (e.cancelable) e.preventDefault();
      const span = touchSpan(e.touches);
      if (!span) return;
      g.pinchedAt = e.timeStamp;
      const step = pinchZoom(g.pinch, span.distance);
      if (!step) return;
      g.pinch = span.distance;
      zoomTo(zoomRef.current + step, { x: span.x, y: span.y });
    };
    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) g.pinch = 0;
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    el.addEventListener("touchend", onTouchEnd, { passive: true });
    el.addEventListener("touchcancel", onTouchEnd, { passive: true });
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
      el.removeEventListener("touchcancel", onTouchEnd);
    };
  }, [zoomTo]);

  const findBot = (id: string) => {
    onSelect(id);
    const at = spotOf(id);
    if (at) centerOn(at.x, at.y, true);
  };

  const dismissHint = () => {
    setHint(false);
    try {
      localStorage.setItem(HINT_KEY, "1");
    } catch {
      // Private mode: the hint just shows again next time.
    }
  };

  const tipBot = tipId ? latest.current.bots.get(tipId) : undefined;

  return (
    <div
      className="relative h-full w-full overflow-hidden"
      style={{ background: night ? "#35634a" : "#58a548" }}
    >
      <div
        ref={scrollRef}
        className="absolute inset-0 overflow-auto [scrollbar-width:none] md:overscroll-contain [&::-webkit-scrollbar]:hidden"
      >
        <div
          ref={groundRef}
          className="flex min-h-full min-w-full [image-rendering:pixelated]"
          style={{
            alignItems: "safe center",
            justifyContent: "safe center",
            paddingTop: insetTop,
            paddingBottom: INSET_BOTTOM,
          }}
        >
          <canvas
            ref={canvasRef}
            tabIndex={0}
            role="application"
            aria-label="Office map. Use the arrow keys or W A S D to walk, Enter to open the bot next to you, Escape to close it."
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
                if (tipId) setTipId(null);
                return;
              }
              const point = toWorld(e.clientX, e.clientY);
              const hit = point ? sim.hitTest(point.x, point.y) : null;
              if (hit !== latest.current.hoverId) {
                latest.current.hoverId = hit;
                setTipId(hit);
              }
              e.currentTarget.style.cursor = hit ? "pointer" : "default";
            }}
            onPointerUp={(e) => {
              const d = drag.current;
              drag.current = null;
              e.currentTarget.style.cursor = "default";
              if (d?.moved) return;
              // The fingers lifting after a pinch are not a tap.
              if (e.timeStamp - gesture.current.pinchedAt < 400) return;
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
              setTipId(null);
            }}
            onKeyDown={(e) => {
              const dir = KEYS[e.key];
              if (dir) {
                e.preventDefault();
                if (e.repeat) sim.held = dir;
                else sim.press(dir);
                return;
              }
              if (e.key === "Escape" && selectedId && onDeselect) {
                e.preventDefault();
                onDeselect();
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
        {tipId && tipBot && (
          <div
            ref={tipRef}
            role="tooltip"
            className="bg-popover text-popover-foreground pointer-events-none invisible absolute z-10 w-56 -translate-x-1/2 -translate-y-full rounded-lg border p-2.5 text-xs shadow-lg"
          >
            <div className="flex items-center gap-2">
              <BotFace bot={tipBot} size={26} />
              <div className="min-w-0">
                <div className="font-semibold break-words">{tipBot.name}</div>
                {tipBot.look && tipBot.role && (
                  <div className="text-muted-foreground truncate">
                    {tipBot.role}
                  </div>
                )}
              </div>
            </div>
            <div className="text-muted-foreground mt-0.5 flex items-center gap-1.5">
              <StatusDot status={tipBot.status} />
              {STATUS_LONG[tipBot.status]}
            </div>
            <div className="text-muted-foreground mt-1 line-clamp-3 leading-snug">
              {tipBot.currentTask ?? WHERE[places.get(tipBot.id) ?? "desk"]}
            </div>
            {tipBot.waitingOn.length > 0 && (
              <div className="text-primary mt-1 font-medium">
                {tipBot.waitingOn.length} waiting on you
              </div>
            )}
            <div className="text-foreground/80 mt-1.5 border-t pt-1.5">
              {clickHint(tipBot.action, false)}
            </div>
          </div>
        )}
      </div>

      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex flex-col items-center gap-2 p-2 md:p-3">
        {hint && (
          <div className="bg-card/95 pointer-events-auto flex w-full max-w-xl items-start gap-3 rounded-xl border px-3 py-2.5 text-xs shadow-lg backdrop-blur">
            <ul className="text-muted-foreground min-w-0 flex-1 list-disc space-y-0.5 pl-4">
              <li>
                <span className="text-foreground font-medium">
                  Walk up to anyone and they tell you what they&apos;re on.
                </span>{" "}
                {isMobile
                  ? "Tap the floor to walk, tap a bot to open it, pinch to zoom."
                  : "Click the map, then arrow keys or WASD to walk. Enter opens whoever is next to you, Esc closes them."}
              </li>
              <li className="hidden md:list-item">
                Find jumps straight to a bot, and a room chip pans to that room.
              </li>
              <li className="hidden md:list-item">
                The status chips filter the floor. Anything a bot needs from you
                lands in Waiting on you, and that bot pulses blue here.
              </li>
            </ul>
            <Button
              variant="ghost"
              size="sm"
              className="h-10 shrink-0 px-2.5 md:h-7 md:px-2"
              onClick={dismissHint}
            >
              Got it
            </Button>
          </div>
        )}
        {replayView && (
          <ReplayBar
            view={replayView}
            onStop={onStopReplay}
            onAgain={() => {
              const r = replayRef.current;
              if (!r) return;
              r.startedAt = performance.now();
              const smoke = world.spots.smoke[0];
              if (smoke) centerOn(smoke.px.x, smoke.px.y, true);
            }}
          />
        )}
        <div className="bg-card/95 pointer-events-auto flex max-w-full items-center gap-1 overflow-x-auto rounded-xl border p-1 shadow-lg backdrop-blur [scrollbar-width:none]">
          {toolbarEnd}
          <FindBot bots={bots} onPick={findBot} />
          <OfficeLegend onShowTips={() => setHint(true)} />
          <Button
            variant="ghost"
            size="sm"
            className="h-10 gap-1.5 px-2.5 md:h-8 md:px-2"
            aria-label="Find me on the map"
            onClick={() => centerOn(sim.player.x, sim.player.y, true)}
          >
            <Crosshair className="size-4" />
            <span className="hidden sm:inline">Find me</span>
          </Button>
        </div>
      </div>

      <div className="bg-card/95 absolute top-1/2 right-2 z-20 flex -translate-y-1/2 flex-col items-center rounded-xl border p-0.5 shadow-lg backdrop-blur md:right-3">
        <Button
          variant="ghost"
          size="icon"
          className="size-10 md:size-8"
          aria-label="Zoom in"
          disabled={zoomIndex === ZOOMS.length - 1}
          onClick={() => zoomTo(zoomIndex + 1)}
        >
          <Plus className="size-4" />
        </Button>
        <span className="py-0.5 text-center text-[11px] tabular-nums">
          {zoomed ? `${zoom}×` : "Fit"}
        </span>
        <Button
          variant="ghost"
          size="icon"
          className="size-10 md:size-8"
          aria-label="Zoom out"
          disabled={zoomIndex === 0}
          onClick={() => zoomTo(zoomIndex - 1)}
        >
          <Minus className="size-4" />
        </Button>
      </div>

      <ul className="bg-card sr-only focus-within:not-sr-only focus-within:absolute focus-within:inset-x-0 focus-within:bottom-0 focus-within:z-30 focus-within:flex focus-within:flex-wrap focus-within:gap-1.5 focus-within:border-t focus-within:p-2">
        {bots.map((bot) => (
          <li key={bot.id}>
            <button
              type="button"
              className="focus-visible:ring-ring rounded-md border px-2 py-1 text-xs outline-none focus-visible:ring-2"
              onClick={() => onSelect(bot.id)}
            >
              {bot.name}, {bot.team}, {STATUS_LONG[bot.status]}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
