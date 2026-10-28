"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { prefersReducedMotion, subscribeFrame } from "./animation-loop";
import { STATUS_LONG, type OfficeBot, type Place } from "./office-model";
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
const PHONE_WIDTH = 640;
const PHONE_MIN_SCALE = 1.15;
const EDGE = 72;

function groupBots(bots: OfficeBot[]): TeamGroup[] {
  const groups = new Map<string, TeamGroup>();
  for (const bot of bots) {
    const group = groups.get(bot.team) ?? {
      team: bot.team,
      source: bot.source,
      botIds: [],
    };
    group.botIds.push(bot.id);
    groups.set(bot.team, group);
  }
  return [...groups.values()];
}

function monoFont(): string {
  const value = getComputedStyle(document.documentElement)
    .getPropertyValue("--font-ibm-plex-mono")
    .trim();
  return value
    ? `${value}, ui-monospace, monospace`
    : "ui-monospace, monospace";
}

// The office as a walkable 16-bit map (Gather style): every bot is an
// avatar in its team's room or out on a break, and "You" can walk up to
// anyone. Click or tap a bot to open it; click the floor to walk there.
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
  const scrollRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const view = useRef<{
    s: number;
    dpr: number;
    css: number;
    layer: HTMLCanvasElement;
  } | null>(null);
  const [cssScale, setCssScale] = useState(0);
  const [font, setFont] = useState("ui-monospace, monospace");
  const [fontsLoaded, setFontsLoaded] = useState(false);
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
    setFont(monoFont());
    void document.fonts.ready.then(() => setFontsLoaded(true));
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const mapWidth = world.cols * TILE;
    const measure = () => {
      const width = el.clientWidth;
      setCssScale(
        width < PHONE_WIDTH
          ? Math.max(width / mapWidth, PHONE_MIN_SCALE)
          : width / mapWidth,
      );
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
    drawStaticWorld(ctx, world, s, font);
    view.current = { s, dpr, css: cssScale, layer };
  }, [world, cssScale, font, fontsLoaded]);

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
        if (!player.path.length) return;
        const scroller = scrollRef.current;
        if (scroller && scroller.scrollWidth > scroller.clientWidth) {
          const px = player.x * v.css;
          if (px < scroller.scrollLeft + EDGE) scroller.scrollLeft = px - EDGE;
          else if (px > scroller.scrollLeft + scroller.clientWidth - EDGE) {
            scroller.scrollLeft = px - scroller.clientWidth + EDGE;
          }
        }
        const main = document.getElementById("main-content");
        if (main && document.activeElement === canvas) {
          const top = canvas.getBoundingClientRect().top + player.y * v.css;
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
    const scroller = scrollRef.current;
    const v = view.current;
    if (!actor || !scroller || !v) return;
    const px = actor.x * v.css;
    if (
      px < scroller.scrollLeft ||
      px > scroller.scrollLeft + scroller.clientWidth
    ) {
      scroller.scrollTo({
        left: px - scroller.clientWidth / 2,
        behavior: "smooth",
      });
    }
  }, [selectedId, sim]);

  const toWorld = (clientX: number, clientY: number) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect?.width) return null;
    return {
      x: ((clientX - rect.left) / rect.width) * world.cols * TILE,
      y: ((clientY - rect.top) / rect.height) * world.rows * TILE,
    };
  };

  return (
    <div className="flex flex-col gap-2">
      <div
        ref={scrollRef}
        className="overflow-x-auto overflow-y-hidden rounded-xl"
        style={{ background: "#4d4570" }}
      >
        <canvas
          ref={canvasRef}
          tabIndex={0}
          role="application"
          aria-label="Office map. Use the arrow keys or W A S D to walk, Enter to open the bot next to you."
          className="focus-visible:ring-ring block outline-none [image-rendering:pixelated] focus-visible:ring-2"
          onClick={(e) => {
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
          onPointerMove={(e) => {
            if (e.pointerType !== "mouse") return;
            const point = toWorld(e.clientX, e.clientY);
            const hit = point ? sim.hitTest(point.x, point.y) : null;
            latest.current.hoverId = hit;
            e.currentTarget.style.cursor = hit ? "pointer" : "default";
          }}
          onPointerLeave={() => {
            latest.current.hoverId = null;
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
      <p className="text-muted-foreground px-0.5 text-xs">
        Click the map, then walk with the arrow keys or WASD. Walk up to a bot
        and press Enter, or click or tap anyone to see what they&apos;re doing.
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
