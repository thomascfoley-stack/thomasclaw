import { spriteLights } from "./atlas";
import { deskLook } from "./furniture-sprites";
import {
  CELL_FLOOR,
  CELL_WALL,
  TILE,
  type Room,
  type World,
} from "./world-layout";
import type { Pen } from "./world-tiles";

// Light and shade: the shadow a wall drops on the floor beside it,
// daylight (or moonlight) falling in through each window, and outside
// daytime the dark with a pool of light in every room and at every lamp.

const LIT: ReadonlySet<Room["kind"]> = new Set([
  "team",
  "lobby",
  "kitchen",
  "lounge",
  "bath",
]);

// Walls stand taller than the floor: a soft band under every wall face and
// a thinner one beside every wall edge.
export function wallShadows(p: Pen, world: World) {
  const kind = (cx: number, cy: number) =>
    cx < 0 || cy < 0 || cx >= world.cols || cy >= world.rows
      ? 0
      : world.cell[cy * world.cols + cx];
  for (let cy = 0; cy < world.rows; cy++) {
    for (let cx = 0; cx < world.cols; cx++) {
      if (kind(cx, cy) !== CELL_FLOOR) continue;
      const x = cx * TILE;
      const y = cy * TILE;
      if (kind(cx, cy - 1) === CELL_WALL) {
        p(x, y, TILE, 2, "rgba(30,20,50,.22)");
        p(x, y + 2, TILE, 2, "rgba(30,20,50,.13)");
        p(x, y + 4, TILE, 3, "rgba(30,20,50,.06)");
      }
      if (kind(cx - 1, cy) === CELL_WALL) {
        p(x, y, 2, TILE, "rgba(30,20,50,.12)");
        p(x + 2, y, 2, TILE, "rgba(30,20,50,.05)");
      }
      if (kind(cx + 1, cy) === CELL_WALL) {
        p(x + TILE - 1, y, 1, TILE, "rgba(30,20,50,.08)");
      }
      if (kind(cx, cy + 1) === CELL_WALL) {
        p(x, y + TILE - 1, TILE, 1, "rgba(255,255,255,.14)");
      }
    }
  }
}

// A slanted shaft of light on the floor under every window.
export function windowLight(
  ctx: CanvasRenderingContext2D,
  world: World,
  s: number,
  phase: Phase,
) {
  const rgb =
    phase === "night"
      ? "150,175,255"
      : phase === "day"
        ? "255,246,205"
        : "255,196,150";
  const strength = phase === "night" ? 0.2 : 0.34;
  for (const f of world.furniture) {
    if (f.kind !== "window") continue;
    const roomIndex = world.roomOf[(f.y + 1) * world.cols + f.x] ?? -1;
    const room = roomIndex >= 0 ? world.rooms[roomIndex] : undefined;
    if (!room) continue;
    const top = (f.y + 1) * TILE;
    const reach = Math.min(54, room.h * TILE - 6);
    const left = f.x * TILE + 3;
    const right = (f.x + f.w) * TILE - 3;
    const maxX = (room.x + room.w) * TILE;
    const slant = Math.min(12, Math.max(0, maxX - right));
    const shaft = ctx.createLinearGradient(0, top * s, 0, (top + reach) * s);
    shaft.addColorStop(0, `rgba(${rgb},${strength})`);
    shaft.addColorStop(1, `rgba(${rgb},0)`);
    ctx.fillStyle = shaft;
    ctx.beginPath();
    ctx.moveTo(left * s, top * s);
    ctx.lineTo(right * s, top * s);
    ctx.lineTo((right + slant) * s, (top + reach) * s);
    ctx.lineTo((left + slant - 4) * s, (top + reach) * s);
    ctx.closePath();
    ctx.fill();
  }
}

export type Phase = "dawn" | "day" | "dusk" | "night";

// The hour decides the light: lamps come on at dusk and stay on to dawn.
export function phaseAt(hour: number): Phase {
  if (hour < 5 || hour >= 19) return "night";
  if (hour < 7) return "dawn";
  if (hour < 17) return "day";
  return "dusk";
}

type Lamp = {
  x: number;
  y: number;
  radius: number;
  color: string;
  power: number;
};

// Every lamp, screen and tank on the map that gives off light, in world
// pixels, read from the sprites' own light marks.
export function worldLamps(world: World): Lamp[] {
  const lamps: Lamp[] = [];
  const add = (sprite: string, x: number, y: number) => {
    for (const l of spriteLights(sprite)) {
      lamps.push({
        x: x + l.x,
        y: y + l.y,
        radius: l.radius,
        color: l.color,
        power: l.intensity,
      });
    }
  };
  for (const f of world.furniture) {
    const x = f.x * TILE;
    const y = f.y * TILE;
    if (f.kind === "prop" && f.sprite) add(f.sprite, x, y);
    else if (f.kind === "desk") add(deskLook(f.x, f.y).item[0], x, y);
    else if (f.kind === "tv") add("break-tv", x + (f.w * TILE - 32) / 2, y);
    else if (f.kind === "reception") add("lobby-reception", x, y - TILE);
  }
  return lamps;
}

const SHADE: Record<Exclude<Phase, "day">, { fill: string; room: number }> = {
  night: { fill: "rgba(14,12,52,.6)", room: 0.42 },
  dusk: { fill: "rgba(74,34,72,.28)", room: 0.5 },
  dawn: { fill: "rgba(46,52,104,.24)", room: 0.5 },
};

// The dark that falls over the finished frame outside daytime, as its own
// layer: deep blue at night, plum at dusk. Every lit room keeps a soft pool
// of its own light and every lamp cuts a brighter, warmer one, so the
// office glows from inside and the yard goes dark around its lamp posts.
export function buildShade(
  world: World,
  s: number,
  width: number,
  height: number,
  phase: Phase,
): HTMLCanvasElement | null {
  if (phase === "day") return null;
  const tone = SHADE[phase];
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const d = canvas.getContext("2d");
  if (!d) return null;
  d.fillStyle = tone.fill;
  d.fillRect(0, 0, width, height);
  const yard = world.rooms.find((r) => r.kind === "yard");
  if (yard && phase === "night") {
    d.fillStyle = "rgba(8,10,40,.22)";
    d.fillRect(0, yard.y * TILE * s, width, height);
  }
  const lamps = worldLamps(world);
  d.globalCompositeOperation = "destination-out";
  for (const r of world.rooms) {
    if (!LIT.has(r.kind)) continue;
    const rx = (r.w / 2 + 1) * TILE * s;
    const ry = (r.h / 2 + 1) * TILE * s;
    d.save();
    d.translate((r.x + r.w / 2) * TILE * s, (r.y + r.h / 2) * TILE * s);
    d.scale(1, ry / rx);
    const hole = d.createRadialGradient(0, 0, 0, 0, 0, rx);
    hole.addColorStop(0, `rgba(0,0,0,${tone.room})`);
    hole.addColorStop(0.65, `rgba(0,0,0,${tone.room * 0.6})`);
    hole.addColorStop(1, "rgba(0,0,0,0)");
    d.fillStyle = hole;
    d.beginPath();
    d.arc(0, 0, rx, 0, Math.PI * 2);
    d.fill();
    d.restore();
  }
  for (const l of lamps) {
    const r = l.radius * 1.5 * s;
    const hole = d.createRadialGradient(
      l.x * s,
      l.y * s,
      0,
      l.x * s,
      l.y * s,
      r,
    );
    hole.addColorStop(0, `rgba(0,0,0,${Math.min(0.95, l.power)})`);
    hole.addColorStop(0.5, `rgba(0,0,0,${Math.min(0.6, l.power * 0.55)})`);
    hole.addColorStop(1, "rgba(0,0,0,0)");
    d.fillStyle = hole;
    d.fillRect(l.x * s - r, l.y * s - r, r * 2, r * 2);
  }
  d.globalCompositeOperation = "lighter";
  for (const l of lamps) {
    const r = l.radius * 1.3 * s;
    const glow = d.createRadialGradient(
      l.x * s,
      l.y * s,
      0,
      l.x * s,
      l.y * s,
      r,
    );
    glow.addColorStop(0, `${l.color}${phase === "night" ? "3d" : "2b"}`);
    glow.addColorStop(1, `${l.color}00`);
    d.fillStyle = glow;
    d.fillRect(l.x * s - r, l.y * s - r, r * 2, r * 2);
  }
  return canvas;
}
