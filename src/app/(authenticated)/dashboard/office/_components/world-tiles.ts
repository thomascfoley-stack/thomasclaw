import { hashString } from "./office-model";
import { drawSprite, varietyFrame } from "./atlas";
import { furnitureSprite } from "./furniture-sprites";
import { wallDecor } from "./wall-decor";
import { wallShadows, windowLight, type Phase } from "./world-light";
import {
  CELL_FENCE,
  CELL_FLOOR,
  CELL_WALL,
  TILE,
  type FloorStyle,
  type Furniture,
  type World,
} from "./world-layout";

// Everything on the map that doesn't move, painted once per layout and
// size into an offscreen canvas: floors, walls, furniture and room signs.

export type Pen = (
  x: number,
  y: number,
  w: number,
  h: number,
  c: string,
) => void;

export function penFor(ctx: CanvasRenderingContext2D, s: number): Pen {
  return (x, y, w, h, c) => {
    const x0 = Math.round(x * s);
    const y0 = Math.round(y * s);
    ctx.fillStyle = c;
    ctx.fillRect(
      x0,
      y0,
      Math.round((x + w) * s) - x0,
      Math.round((y + h) * s) - y0,
    );
  };
}

const INK = "#1c1727";

const FLOOR_SPRITE: Record<FloorStyle, string | null> = {
  carpet: "floor-carpet",
  hall: "floor-oak",
  lobby: "floor-oak",
  kitchen: "floor-tile",
  lounge: "floor-oak",
  bath: "floor-tile",
  nap: "floor-carpet",
  grass: "floor-grass",
  court: null,
};

// A wash over the floor art: a team room's carpet takes its team's colour,
// so each room still reads as one block at a glance.
function floorTint(style: FloorStyle, accent: string): string | null {
  if (style === "carpet") return `${accent}59`;
  if (style === "nap") return "rgba(58,38,120,.5)";
  if (style === "bath") return "rgba(120,190,235,.2)";
  return null;
}

function courtTile(p: Pen, cx: number, cy: number) {
  const x = cx * TILE;
  const y = cy * TILE;
  const h = hashString(`${cx},${cy}`);
  p(x, y, 16, 16, cy % 2 ? "#3c7ec4" : "#3777ba");
  if (h % 5 === 0) p(x + (h % 13), y + ((h >>> 5) % 13), 2, 1, "#4488cf");
}

function fencePost(p: Pen, world: World, cx: number, cy: number) {
  const x = cx * TILE;
  const y = cy * TILE;
  if (cy === world.rows - 1) {
    p(x, y + 4, 16, 4, INK);
    p(x, y + 9, 16, 4, INK);
    p(x, y + 5, 16, 2, "#c6955f");
    p(x, y + 10, 16, 2, "#c6955f");
    p(x + 1, y + 1, 5, 14, INK);
    p(x + 10, y + 1, 5, 14, INK);
    p(x + 2, y + 2, 3, 12, "#a3774a");
    p(x + 11, y + 2, 3, 12, "#a3774a");
    p(x + 2, y + 2, 3, 1, "#deb078");
    p(x + 11, y + 2, 3, 1, "#deb078");
  } else {
    p(x + 5, y, 6, 16, INK);
    p(x + 6, y, 4, 16, "#c6955f");
    p(x + 6, y, 1, 16, "#deb078");
    p(x + 5, y + 6, 6, 4, "#a3774a");
  }
}

// The sky behind a window's glass, top and bottom, by time of day.
const SKY: Record<Phase, [string, string]> = {
  day: ["#8fcbf2", "#c4e4f8"],
  dusk: ["#5a4f9a", "#f0a070"],
  night: ["#141a3c", "#1f2a5a"],
  dawn: ["#6f86c9", "#f6c3a2"],
};

// The art draws a back wall as a face two tiles tall under a cap, and
// every other wall as its cap alone. A wall cell is the bottom of a face
// when floor lies south of it and wall stands behind it.
function wallShape(world: World) {
  const kind = (cx: number, cy: number) =>
    cx < 0 || cy < 0 || cx >= world.cols || cy >= world.rows
      ? 0
      : (world.cell[cy * world.cols + cx] ?? 0);
  const faceBottom = (cx: number, cy: number) =>
    kind(cx, cy) === CELL_WALL &&
    kind(cx, cy + 1) === CELL_FLOOR &&
    kind(cx, cy - 1) === CELL_WALL;
  const faceTop = (cx: number, cy: number) =>
    kind(cx, cy) === CELL_WALL && faceBottom(cx, cy + 1);
  const cap = (cx: number, cy: number) =>
    kind(cx, cy) === CELL_WALL && !faceBottom(cx, cy) && !faceTop(cx, cy);
  return { faceBottom, cap };
}

function drawWalls(
  ctx: CanvasRenderingContext2D,
  p: Pen,
  world: World,
  s: number,
  phase: Phase,
) {
  const { faceBottom, cap } = wallShape(world);
  const windows = new Set<number>();
  for (const f of world.furniture) {
    if (f.kind !== "window") continue;
    for (let i = 0; i < f.w; i++) windows.add(f.y * world.cols + f.x + i);
  }
  for (let cy = 0; cy < world.rows; cy++) {
    for (let cx = 0; cx < world.cols; cx++) {
      const x = cx * TILE;
      const y = cy * TILE;
      if (cap(cx, cy)) {
        const mask =
          (cap(cx, cy - 1) ? 1 : 0) |
          (cap(cx + 1, cy) ? 2 : 0) |
          (cap(cx, cy + 1) ? 4 : 0) |
          (cap(cx - 1, cy) ? 8 : 0);
        drawSprite(ctx, s, "wall-plaster-cap", x, y, { frame: `m${mask}` });
        continue;
      }
      if (!faceBottom(cx, cy)) continue;
      // The wall that looks out on the backyard is brick.
      const outside = world.floor[(cy + 1) * world.cols + cx] === "grass";
      const style = outside ? "wall-brick" : "wall-plaster";
      if (windows.has(cy * world.cols + cx)) {
        const [sky, low] = SKY[phase];
        p(x, y - 13, TILE, 22, sky);
        p(x, y - 2, TILE, 8, low);
        drawSprite(ctx, s, `${style}-window`, x, y);
      } else {
        drawSprite(ctx, s, `${style}-face`, x, y, {
          frame: varietyFrame(`${style}-face`, cx, cy),
        });
      }
    }
  }
}

// A stone path from the back door out to the court, and tufts, flowers and
// mushrooms scattered through the grass.
function yardGround(ctx: CanvasRenderingContext2D, world: World, s: number) {
  const yard = world.rooms.find((r) => r.kind === "yard");
  if (!yard || yard.y < 1) return;
  const blocked = new Set<number>();
  for (const f of world.furniture) {
    for (let i = 0; i < f.w; i++) {
      for (let j = 0; j < f.h; j++) {
        blocked.add((f.y + j) * world.cols + f.x + i);
      }
    }
  }
  const path = new Set<number>();
  const doors: number[] = [];
  let courtX = -1;
  for (let cx = 0; cx < world.cols; cx++) {
    if (world.cell[(yard.y - 1) * world.cols + cx] === CELL_FLOOR) {
      doors.push(cx);
    }
    if (courtX < 0 && world.floor[(yard.y + 2) * world.cols + cx] === "court") {
      courtX = cx;
    }
  }
  const first = doors[0];
  const last = doors[doors.length - 1];
  if (first !== undefined && last !== undefined) {
    const row = yard.y + 2;
    for (const cx of doors) {
      path.add(yard.y * world.cols + cx);
      path.add((yard.y + 1) * world.cols + cx);
    }
    const right = courtX > 0 ? courtX - 1 : last + 6;
    for (let cx = 10; cx <= right; cx++) path.add(row * world.cols + cx);
  }
  for (const i of path) {
    if (world.floor[i] !== "grass") continue;
    const cx = i % world.cols;
    const cy = Math.floor(i / world.cols);
    drawSprite(ctx, s, "floor-path", cx * TILE, cy * TILE, {
      frame: varietyFrame("floor-path", cx, cy),
    });
  }
  for (let cy = yard.y; cy < yard.y + yard.h; cy++) {
    for (let cx = yard.x; cx < yard.x + yard.w; cx++) {
      const i = cy * world.cols + cx;
      if (world.floor[i] !== "grass" || path.has(i) || blocked.has(i)) continue;
      const h = hashString(`yard:${cx},${cy}`);
      const roll = h % 40;
      const name =
        roll < 4
          ? "park-tuft"
          : roll === 4
            ? "park-flowers"
            : roll === 5
              ? "park-mushrooms"
              : null;
      if (!name) continue;
      drawSprite(ctx, s, name, cx * TILE, cy * TILE, {
        frame: String((h >>> 8) % 2),
      });
    }
  }
}

function courtLines(p: Pen, world: World) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  world.floor.forEach((style, i) => {
    if (style !== "court") return;
    const cx = i % world.cols;
    const cy = Math.floor(i / world.cols);
    minX = Math.min(minX, cx);
    minY = Math.min(minY, cy);
    maxX = Math.max(maxX, cx);
    maxY = Math.max(maxY, cy);
  });
  if (!Number.isFinite(minX)) return;
  const x0 = minX * TILE + 6;
  const y0 = minY * TILE + 6;
  const x1 = (maxX + 1) * TILE - 6;
  const y1 = (maxY + 1) * TILE - 6;
  const line = "#f2f5f8";
  const edge = "#2b5c94";
  p(x0 - 6, y0 - 6, x1 - x0 + 12, 2, edge);
  p(x0 - 6, y1 + 4, x1 - x0 + 12, 2, edge);
  p(x0 - 6, y0 - 6, 2, y1 - y0 + 12, edge);
  p(x1 + 4, y0 - 6, 2, y1 - y0 + 12, edge);
  p(x0, y0, x1 - x0, 1, line);
  p(x0, y1, x1 - x0 + 1, 1, line);
  p(x0, y0, 1, y1 - y0, line);
  p(x1, y0, 1, y1 - y0, line);
  p(x0, y0 + 14, x1 - x0, 1, line);
  p(x0, y1 - 14, x1 - x0, 1, line);
  const qx = Math.round((x1 - x0) / 4);
  p(x0 + qx, y0 + 14, 1, y1 - y0 - 28, line);
  p(x1 - qx, y0 + 14, 1, y1 - y0 - 28, line);
  p(x0 + qx, Math.round((y0 + y1) / 2), x1 - x0 - qx * 2, 1, line);
}

export type RoomCounts = {
  working: number;
  waiting: number;
  blocked: number;
  here: number;
};

const COUNT_CHIPS: [keyof RoomCounts, string][] = [
  ["working", "#5ee0a0"],
  ["waiting", "#8ebfff"],
  ["blocked", "#ff6d6d"],
];

// The smallest canvas text anyone has to read: the name-tag size, which
// never drops under 9.5 CSS pixels however far the map is zoomed out.
export function labelPx(s: number, dpr: number, base = 5.2): number {
  return Math.round(Math.max(base * s, 9.5 * dpr));
}

// Room plaques, with live counts beside the name: a green, blue and red
// pill for the bots working, waiting and blocked in a team room, or how
// many are in a shared room right now.
export function drawSigns(
  ctx: CanvasRenderingContext2D,
  world: World,
  s: number,
  font: string,
  dpr: number,
  live?: Map<number, RoomCounts>,
) {
  ctx.textBaseline = "middle";
  const namePx = labelPx(s, dpr, 7);
  const chipPx = labelPx(s, dpr, 6);
  const nameFont = `700 ${namePx}px ${font}`;
  const chipFont = `700 ${chipPx}px ${font}`;
  // The plaque grows with the text when the map is zoomed far out.
  const half = Math.max(6.5, namePx / s / 2 + 2.5);
  const radius = Math.max(2 * dpr, 2 * s);
  world.rooms.forEach((room, index) => {
    if (room.kind === "hall") return;
    const yard = room.kind === "yard";
    const cx = (room.x + Math.min(room.w, yard ? 8 : room.w) / 2) * TILE;
    const cy = yard ? room.y * TILE + 9 : (room.y - 2) * TILE + 9;
    const counts = live?.get(index);
    const chips: [string, string][] = [];
    if (counts) {
      if (room.kind === "team") {
        for (const [key, color] of COUNT_CHIPS) {
          if (counts[key] > 0) chips.push([String(counts[key]), color]);
        }
      } else if (counts.here > 0) {
        chips.push([String(counts.here), "#f4f1ea"]);
      }
    }
    ctx.font = chipFont;
    const chipH = chipPx / s + 2.5;
    const chipWidths = chips.map(([n]) =>
      Math.max(chipH, ctx.measureText(n).width / s + 4.5),
    );
    const chipsW = chips.length
      ? chipWidths.reduce((sum, w) => sum + w + 1.5, 0) + 2.5
      : 0;
    const maxW = (room.w - 1) * TILE;
    let label = room.name;
    ctx.font = nameFont;
    while (
      label.length > 3 &&
      ctx.measureText(label).width / s + chipsW + 13 > maxW
    ) {
      label = `${label.slice(0, -2)}…`;
    }
    const textW = ctx.measureText(label).width / s;
    const tw = textW + 13 + chipsW;
    const left = cx - tw / 2;
    const top = cy - half;
    const box = (dx: number, dy: number, w: number, h: number, r: number) => {
      ctx.beginPath();
      ctx.roundRect(
        Math.round((left + dx) * s),
        Math.round((top + dy) * s),
        Math.round(w * s),
        Math.round(h * s),
        r,
      );
    };
    if (yard) {
      ctx.fillStyle = "#5c3a1c";
      ctx.fillRect(
        Math.round((cx - 1) * s),
        Math.round((cy + half) * s),
        Math.round(2 * s),
        Math.round(8 * s),
      );
    }
    ctx.fillStyle = "rgba(10,6,20,.35)";
    box(0, 1.2, tw, half * 2, radius);
    ctx.fill();
    ctx.fillStyle = yard ? "#7a4d24" : "#1c1530";
    box(0, 0, tw, half * 2, radius);
    ctx.fill();
    ctx.strokeStyle = yard ? "rgba(255,230,190,.45)" : "rgba(255,255,255,.28)";
    ctx.lineWidth = Math.max(1, dpr);
    ctx.stroke();
    ctx.fillStyle = room.accent;
    box(1.5, 2, 2.5, half * 2 - 4, radius / 2);
    ctx.fill();
    ctx.font = nameFont;
    ctx.textAlign = "left";
    ctx.fillStyle = yard ? "#fff3d6" : "#ffffff";
    ctx.fillText(label, Math.round((left + 7) * s), Math.round(cy * s));
    let chipX = 7 + textW + 3.5;
    ctx.font = chipFont;
    ctx.textAlign = "center";
    chips.forEach(([n, color], i) => {
      const w = chipWidths[i] ?? chipH;
      ctx.fillStyle = color;
      box(chipX, half - chipH / 2, w, chipH, (chipH * s) / 2);
      ctx.fill();
      ctx.fillStyle = "#141021";
      ctx.fillText(
        n,
        Math.round((left + chipX + w / 2) * s),
        Math.round((cy + 0.2) * s),
      );
      chipX += w + 1.5;
    });
  });
  ctx.textAlign = "start";
}

// Everything on the map that doesn't move, drawn once per layout and zoom.
// Until the atlas has loaded there is no art to draw from.
export function drawStaticWorld(
  ctx: CanvasRenderingContext2D,
  world: World,
  s: number,
  phase: Phase,
) {
  const p = penFor(ctx, s);
  const lampsOn = phase !== "day";
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  for (let cy = 0; cy < world.rows; cy++) {
    for (let cx = 0; cx < world.cols; cx++) {
      const i = cy * world.cols + cx;
      const kind = world.cell[i];
      if (kind !== CELL_FLOOR && kind !== CELL_FENCE) continue;
      const style = kind === CELL_FENCE ? "grass" : (world.floor[i] ?? "hall");
      const name = FLOOR_SPRITE[style];
      if (!name) {
        courtTile(p, cx, cy);
        continue;
      }
      drawSprite(ctx, s, name, cx * TILE, cy * TILE, {
        frame: varietyFrame(name, cx, cy),
      });
      const roomIndex = world.roomOf[i] ?? -1;
      const tint = floorTint(
        style,
        world.rooms[roomIndex]?.accent ?? "#9aa7c7",
      );
      if (tint) p(cx * TILE, cy * TILE, TILE, TILE, tint);
    }
  }
  yardGround(ctx, world, s);
  courtLines(p, world);
  drawWalls(ctx, p, world, s, phase);
  for (let cy = 0; cy < world.rows; cy++) {
    for (let cx = 0; cx < world.cols; cx++) {
      if (world.cell[cy * world.cols + cx] === CELL_FENCE) {
        fencePost(p, world, cx, cy);
      }
    }
  }
  wallShadows(p, world);
  windowLight(ctx, world, s, phase);
  wallDecor(ctx, world, s);
  const floorLayer = (f: Furniture) =>
    f.kind === "rug" || f.kind === "mat" ? -1 : 0;
  const ordered = [...world.furniture].sort(
    (a, b) => floorLayer(a) - floorLayer(b) || a.y + a.h - (b.y + b.h),
  );
  for (const f of ordered) {
    const roomIndex = world.roomOf[f.y * world.cols + f.x] ?? -1;
    furnitureSprite(ctx, s, p, f, world.rooms[roomIndex], lampsOn);
  }
}
