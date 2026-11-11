import {
  CELL_FLOOR,
  CELL_WALL,
  TILE,
  type Room,
  type World,
} from "./world-layout";
import type { Pen } from "./world-tiles";

// Light and shade for the static layer: the shadow a wall drops on the
// floor beside it, daylight (or moonlight) falling in through each window,
// and at night the dark with a pool of lamp light in every room.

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
  night: boolean,
) {
  const rgb = night ? "150,175,255" : "255,246,205";
  const strength = night ? 0.2 : 0.34;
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

// Night: the whole map goes dark and blue, then every lit room gets its
// lamp light back as a warm pool, so the office glows from inside.
export function nightfall(
  ctx: CanvasRenderingContext2D,
  world: World,
  s: number,
) {
  const dark = document.createElement("canvas");
  dark.width = ctx.canvas.width;
  dark.height = ctx.canvas.height;
  const d = dark.getContext("2d");
  if (!d) return;
  d.fillStyle = "rgba(14,12,52,.5)";
  d.fillRect(0, 0, dark.width, dark.height);
  const yard = world.rooms.find((r) => r.kind === "yard");
  if (yard) {
    d.fillStyle = "rgba(8,10,40,.2)";
    d.fillRect(0, yard.y * TILE * s, dark.width, dark.height);
  }
  const pools = world.rooms
    .filter((r) => LIT.has(r.kind))
    .map((r) => ({
      x: (r.x + r.w / 2) * TILE * s,
      y: (r.y + r.h / 2) * TILE * s,
      rx: (r.w / 2 + 1) * TILE * s,
      ry: (r.h / 2 + 1) * TILE * s,
    }));
  d.globalCompositeOperation = "destination-out";
  for (const pool of pools) {
    d.save();
    d.translate(pool.x, pool.y);
    d.scale(1, pool.ry / pool.rx);
    const hole = d.createRadialGradient(0, 0, 0, 0, 0, pool.rx);
    hole.addColorStop(0, "rgba(0,0,0,.8)");
    hole.addColorStop(0.6, "rgba(0,0,0,.5)");
    hole.addColorStop(1, "rgba(0,0,0,0)");
    d.fillStyle = hole;
    d.beginPath();
    d.arc(0, 0, pool.rx, 0, Math.PI * 2);
    d.fill();
    d.restore();
  }
  ctx.drawImage(dark, 0, 0);
  for (const pool of pools) {
    ctx.save();
    ctx.translate(pool.x, pool.y);
    ctx.scale(1, pool.ry / pool.rx);
    const warm = ctx.createRadialGradient(0, 0, 0, 0, 0, pool.rx);
    warm.addColorStop(0, "rgba(255,214,140,.16)");
    warm.addColorStop(1, "rgba(255,214,140,0)");
    ctx.fillStyle = warm;
    ctx.beginPath();
    ctx.arc(0, 0, pool.rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}
