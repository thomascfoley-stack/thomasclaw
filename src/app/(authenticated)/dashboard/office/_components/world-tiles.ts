import { hashString } from "./office-model";
import { mix, shade } from "./sprites";
import {
  CELL_FENCE,
  CELL_FLOOR,
  CELL_WALL,
  TILE,
  type FloorStyle,
  type Furniture,
  type Room,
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

const WALL_TOP = "#4d4570";
const WALL_TOP_EDGE = "#6d6396";
const WALL_CAP = "#5e5585";

const FACE: Partial<Record<Room["kind"], string>> = {
  nap: "#6a58a6",
  bath: "#cfeef2",
  kitchen: "#fdf3dc",
  lounge: "#f3d9c2",
  lobby: "#f6e8cc",
  yard: "#e8d9bd",
};

function floorTile(
  p: Pen,
  style: FloorStyle,
  accent: string,
  cx: number,
  cy: number,
) {
  const x = cx * TILE;
  const y = cy * TILE;
  const h = hashString(`${cx},${cy}`);
  switch (style) {
    case "carpet": {
      const base = mix(accent, "#ffffff", 0.62);
      p(x, y, 16, 16, base);
      p(x + ((h >> 2) % 12), y + ((h >> 6) % 12), 2, 1, shade(base, -14));
      p(x + ((h >> 9) % 12), y + ((h >> 13) % 12), 1, 2, shade(base, 10));
      if ((cx + cy) % 2 === 0) p(x, y, 16, 16, "rgba(255,255,255,.06)");
      break;
    }
    case "hall":
      p(x, y, 16, 16, "#d6dce8");
      p(x, y, 16, 1, "#c6cede");
      p(x, y, 1, 16, "#c6cede");
      break;
    case "lobby":
      p(x, y, 16, 16, "#f1ebe0");
      p(x, y, 16, 1, "#e3d9c9");
      p(x, y, 1, 16, "#e3d9c9");
      if (h % 3 === 0) {
        for (let i = 0; i < 6; i++) p(x + 3 + i, y + 3 + i, 1, 1, "#e6dccb");
      }
      break;
    case "kitchen":
      for (let i = 0; i < 4; i++) {
        p(
          x + (i % 2) * 8,
          y + Math.floor(i / 2) * 8,
          8,
          8,
          (i + cx + cy) % 2 ? "#f6f2e8" : "#a9d6e5",
        );
      }
      break;
    case "lounge":
      p(x, y, 16, 16, "#cf955f");
      for (let row = 0; row < 4; row++) {
        p(x, y + row * 4 + 3, 16, 1, "#b77d4b");
        p(x + ((h >> (row * 3)) % 16), y + row * 4, 1, 3, "#a86f40");
      }
      break;
    case "bath":
      p(x, y, 16, 16, "#e4f4f7");
      p(x + 7, y, 1, 16, "#c6e2e8");
      p(x, y + 7, 16, 1, "#c6e2e8");
      p(x, y, 16, 1, "#c6e2e8");
      p(x, y, 1, 16, "#c6e2e8");
      break;
    case "nap":
      p(x, y, 16, 16, "#43356e");
      p(x + ((h >> 3) % 14), y + ((h >> 7) % 14), 2, 1, "#4e3f7e");
      p(x + ((h >> 11) % 14), y + ((h >> 15) % 14), 1, 1, "#5b4a8f");
      break;
    case "court":
      p(x, y, 16, 16, cy % 2 ? "#3c7ec4" : "#3873b5");
      break;
    case "grass": {
      p(x, y, 16, 16, "#6cc24a");
      p(x + (h % 13), y + ((h >> 4) % 13), 1, 2, "#5aab3b");
      p(x + ((h >> 8) % 13), y + ((h >> 12) % 13), 1, 2, "#5aab3b");
      p(x + ((h >> 16) % 13), y + ((h >> 20) % 13), 1, 1, "#86d968");
      if (h % 23 === 0) p(x + 6, y + 6, 2, 2, "#fff27a");
      break;
    }
  }
}

function wallTile(p: Pen, world: World, cx: number, cy: number) {
  const x = cx * TILE;
  const y = cy * TILE;
  const below = cy + 1 < world.rows ? (cy + 1) * world.cols + cx : -1;
  const belowFloor = below >= 0 && world.cell[below] === CELL_FLOOR;
  if (belowFloor) {
    const roomIndex = world.roomOf[below] ?? -1;
    const room = roomIndex >= 0 ? world.rooms[roomIndex] : undefined;
    const face =
      room?.kind === "team"
        ? "#f3e6cf"
        : ((room ? FACE[room.kind] : undefined) ?? "#e6dccb");
    p(x, y, 16, 16, face);
    p(x, y, 16, 3, WALL_CAP);
    p(x, y + 3, 16, 1, shade(face, -28));
    p(x, y + 13, 16, 3, "#9b7b5b");
    p(x, y + 13, 16, 1, "#b8946c");
    if (room?.kind === "team") {
      p(x, y + 8, 16, 2, room.accent);
      p(x, y + 10, 16, 1, shade(room.accent, -35));
    }
    return;
  }
  p(x, y, 16, 16, WALL_TOP);
  p(x, y + 7, 16, 1, "#463f66");
  const floorAt = (ox: number, oy: number) => {
    const nx = cx + ox;
    const ny = cy + oy;
    if (nx < 0 || ny < 0 || nx >= world.cols || ny >= world.rows) return false;
    return world.cell[ny * world.cols + nx] === CELL_FLOOR;
  };
  if (floorAt(-1, 0)) p(x, y, 2, 16, WALL_TOP_EDGE);
  if (floorAt(1, 0)) p(x + 14, y, 2, 16, WALL_TOP_EDGE);
  if (floorAt(0, -1)) p(x, y, 16, 2, WALL_TOP_EDGE);
}

function fenceTile(p: Pen, world: World, cx: number, cy: number) {
  floorTile(p, "grass", "#000000", cx, cy);
  const x = cx * TILE;
  const y = cy * TILE;
  if (cy === world.rows - 1) {
    p(x, y + 5, 16, 2, "#c99a62");
    p(x, y + 10, 16, 2, "#c99a62");
    p(x + 2, y + 2, 3, 12, "#a87a46");
    p(x + 11, y + 2, 3, 12, "#a87a46");
    p(x + 2, y + 2, 3, 1, "#e0b77f");
    p(x + 11, y + 2, 3, 1, "#e0b77f");
  } else {
    p(x + 6, y, 4, 16, "#c99a62");
    p(x + 6, y, 1, 16, "#e0b77f");
    p(x + 5, y + 6, 6, 4, "#a87a46");
  }
}

function furnitureSprite(
  p: Pen,
  f: Furniture,
  room: Room | undefined,
  night: boolean,
) {
  const x = f.x * TILE;
  const y = f.y * TILE;
  const w = f.w * TILE;
  const h = f.h * TILE;
  switch (f.kind) {
    case "desk": {
      p(x + 1, y + 2, w - 2, 10, "#c98d55");
      p(x + 1, y + 2, w - 2, 1, "#e2a96d");
      p(x + 1, y + 12, w - 2, 4, "#9a663a");
      p(x + 2, y + 16, 2, 2, "#6e4a2c");
      p(x + w - 4, y + 16, 2, 2, "#6e4a2c");
      p(x + 8, y - 4, 16, 11, "#2d2b3a");
      p(x + 14, y + 7, 4, 2, "#2d2b3a");
      p(x + 11, y + 9, 10, 2, "#e6e8ef");
      p(x + 3, y + 4, 4, 6, "#ffffff");
      p(x + 4, y + 5, 2, 1, "#9aa3b5");
      p(x + 4, y + 7, 2, 1, "#9aa3b5");
      p(x + 26, y + 5, 3, 3, "#f7f4ee");
      p(x + 26, y + 5, 3, 1, f.accent ?? "#e2b15a");
      p(x + 10, y + 19, 12, 7, "#4a3f63");
      p(x + 9, y + 26, 14, 4, "#3b3252");
      break;
    }
    case "plant":
      p(x + 4, y + 9, 8, 6, "#c0643a");
      p(x + 3, y + 8, 10, 2, "#d9774a");
      p(x + 2, y + 2, 12, 7, "#3fa34d");
      p(x + 4, y - 2, 8, 6, "#58c35f");
      p(x + 6, y + 1, 2, 2, "#8be38f");
      break;
    case "bed":
      p(x, y, 16, 32, "#8a5a3c");
      p(x + 1, y + 2, 14, 28, "#f1ede4");
      p(x + 3, y + 3, 10, 6, "#ffffff");
      p(x + 1, y + 12, 14, 18, "#7aa2e3");
      p(x + 1, y + 12, 14, 2, "#9dbcf0");
      break;
    case "nightstand":
      p(x + 3, y + 5, 10, 10, "#8a5a3c");
      p(x + 3, y + 5, 10, 2, "#a8744e");
      p(x + 6, y - 1, 4, 5, "#ffe28a");
      p(x + 7, y + 3, 2, 2, "#6b4a2e");
      break;
    case "couch":
      p(x, y + 2, w, 10, "#c4505f");
      p(x, y + 2, w, 1, "#de6b7a");
      for (let i = 1; i < f.w; i++) p(x + i * 16, y + 3, 1, 8, "#a8424f");
      p(x, y + 11, w, 5, "#8e3b46");
      p(x, y + 1, 3, 14, "#a8424f");
      p(x + w - 3, y + 1, 3, 14, "#a8424f");
      break;
    case "tv":
      p(x + 2, y + 8, w - 4, 7, "#5b4636");
      p(x + 2, y + 8, w - 4, 1, "#7a5f49");
      p(x + 4, y - 7, w - 8, 14, "#1e1e28");
      p(x + 6, y - 5, w - 12, 10, "#2c4a7a");
      p(x + 6, y - 5, w - 12, 3, "#3f6aa8");
      p(x + 10, y + 1, 8, 2, "#7ed348");
      break;
    case "rug": {
      const base = room?.kind === "nap" ? "#6d5ba8" : "#e9c46a";
      p(x, y, w, h, shade(base, -30));
      p(x + 2, y + 2, w - 4, h - 4, base);
      p(x + 5, y + 5, w - 10, h - 10, shade(base, 18));
      break;
    }
    case "counter":
      p(x, y, w, 10, "#ece7db");
      p(x, y, w, 1, "#ffffff");
      p(x, y + 10, w, 6, "#8a6f52");
      for (let i = 1; i < f.w; i++) p(x + i * 16, y + 11, 1, 5, "#6e573f");
      p(x + w - 26, y + 2, 12, 6, "#a9c6d6");
      p(x + w - 21, y, 2, 3, "#9aa5b1");
      break;
    case "coffee":
      p(x + 3, y - 5, 10, 13, "#2f2f38");
      p(x + 4, y - 4, 8, 3, "#4a4a58");
      p(x + 10, y - 2, 1, 1, "#ff5c5c");
      p(x + 6, y + 4, 4, 4, "#ffffff");
      p(x + 7, y + 5, 2, 2, "#7a4a2a");
      break;
    case "fridge":
      p(x + 1, y - 9, 14, 24, "#e8edf2");
      p(x + 1, y - 9, 14, 1, "#ffffff");
      p(x + 1, y - 1, 14, 1, "#c5ced8");
      p(x + 12, y - 6, 1, 4, "#9aa5b1");
      p(x + 12, y + 2, 1, 6, "#9aa5b1");
      break;
    case "table":
      p(x + 2, y + 3, 28, 22, "#d9a36a");
      p(x + 2, y + 3, 28, 2, "#ebba84");
      p(x + 2, y + 25, 28, 3, "#a8743f");
      p(x + 12, y + 10, 8, 6, "#f2f2f2");
      p(x + 13, y + 9, 2, 2, "#ef4444");
      p(x + 16, y + 9, 2, 2, "#f59e0b");
      p(x + 14, y + 11, 3, 2, "#22c55e");
      break;
    case "stool":
      p(x + 4, y + 5, 8, 7, "#8a5a3c");
      p(x + 4, y + 5, 8, 2, "#a8744e");
      break;
    case "stall":
      p(x, y - 8, 16, 22, "#b8c4cc");
      p(x + 2, y - 6, 12, 19, "#9fb3bf");
      p(x + 2, y - 6, 12, 1, "#c9d6de");
      p(x + 11, y + 3, 2, 2, "#5f6f7a");
      break;
    case "sink":
      p(x + 3, y + 2, 11, 12, "#e8f0f5");
      p(x + 5, y + 4, 7, 7, "#b8d4e3");
      p(x + 12, y + 6, 3, 2, "#9aa5b1");
      break;
    case "tree":
      p(x + 12, y + 16, 8, 14, "#7a4a2a");
      p(x + 13, y + 16, 2, 14, "#94603a");
      p(x - 2, y - 2, 36, 20, "#2f8f46");
      p(x + 2, y - 8, 28, 8, "#3fae58");
      p(x + 6, y - 11, 18, 4, "#3fae58");
      p(x + 6, y - 4, 10, 6, "#58c86c");
      p(x + 20, y + 4, 8, 5, "#58c86c");
      p(x - 2, y + 16, 36, 2, "#287a3c");
      break;
    case "bench":
      p(x + 1, y, 30, 3, "#8a5a2c");
      p(x + 1, y + 5, 30, 4, "#b98148");
      p(x + 1, y + 5, 30, 1, "#d39a5c");
      p(x + 3, y + 9, 2, 5, "#5c3a1c");
      p(x + 27, y + 9, 2, 5, "#5c3a1c");
      break;
    case "flowers":
      for (const [fx, fy, c] of [
        [3, 6, "#ff6b8b"],
        [8, 3, "#ffd166"],
        [11, 9, "#ff6b8b"],
        [5, 11, "#b59cff"],
      ] as const) {
        p(x + fx, y + fy + 2, 1, 3, "#3f8f3a");
        p(x + fx - 1, y + fy, 3, 2, c);
      }
      break;
    case "reception":
      p(x, y + 1, w, 13, "#7a5236");
      p(x, y + 1, w, 3, "#e2b15a");
      p(x + 18, y - 5, 12, 8, "#2d2b3a");
      p(x + 19, y - 4, 10, 6, "#3b6ea5");
      p(x + 6, y + 6, 4, 3, "#f4f1ea");
      break;
    case "cooler":
      p(x + 3, y + 3, 10, 12, "#e8edf2");
      p(x + 4, y - 6, 8, 9, "#9fd8f2");
      p(x + 5, y - 5, 2, 7, "#c8ecfb");
      p(x + 6, y + 7, 4, 2, "#5ec2e0");
      break;
    case "bookshelf": {
      p(x + 1, y - 10, w - 2, 24, "#6b4a2e");
      const colors = [
        "#ef4444",
        "#3b82f6",
        "#22c55e",
        "#f59e0b",
        "#8b5cf6",
        "#ec4899",
      ];
      for (let shelf = 0; shelf < 3; shelf++) {
        p(x + 2, y - 9 + shelf * 8 + 7, w - 4, 1, "#4e3420");
        for (let b = 0; b < 7; b++) {
          p(
            x + 3 + b * 4,
            y - 9 + shelf * 8 + 1,
            3,
            6,
            colors[(b + shelf * 2) % colors.length] ?? "#ef4444",
          );
        }
      }
      break;
    }
    case "net":
      p(x + 7, y - 3, 2, h + 6, "#6b7280");
      for (let i = 0; i < h; i += 3) p(x + 5, y + i, 6, 1, "#e5e7eb");
      p(x + 5, y, 6, 1, "#ffffff");
      break;
    case "mat":
      p(x + 1, y + 3, w - 2, 11, "#a8452f");
      p(x + 3, y + 5, w - 6, 7, "#c75a3f");
      break;
    case "window": {
      p(x + 2, y + 2, w - 4, 11, "#3b3252");
      const sky = night ? "#1b2447" : "#9fd3f5";
      p(x + 3, y + 3, w - 6, 9, sky);
      if (night) {
        p(x + 6, y + 5, 1, 1, "#f4f1ea");
        p(x + w - 9, y + 8, 1, 1, "#f4f1ea");
        p(x + w - 6, y + 4, 2, 2, "#fff3c2");
      } else {
        p(x + 4, y + 4, 4, 2, "#ffffff");
        p(x + w - 10, y + 7, 5, 2, "#ffffff");
        p(x + w - 6, y + 3, 2, 2, "#fff27a");
      }
      p(x + Math.floor(w / 2), y + 3, 1, 9, "#3b3252");
      p(x + 3, y + 7, w - 6, 1, "#3b3252");
      break;
    }
    case "dumpster":
      p(x + 2, y + 30, w - 4, 2, "rgba(20,12,30,.3)");
      p(x + 1, y + 6, w - 2, 24, "#1d1626");
      p(x + 2, y + 7, w - 4, 22, "#2f7a62");
      p(x + 2, y + 7, w - 4, 2, "#4aa386");
      p(x + 2, y + 3, w - 4, 5, "#276852");
      p(x + 3, y + 2, w - 6, 2, "#3b8d73");
      p(x + 2, y + 17, w - 4, 1, "#245c4b");
      for (let i = 0; i < 3; i++) p(x + 6 + i * 12, y + 11, 6, 4, "#245c4b");
      p(x + 20, y + 20, 10, 5, "#e8e4dc");
      p(x + 21, y + 21, 8, 3, "#c43b6e");
      p(x + 4, y + 29, 5, 3, "#1d1626");
      p(x + w - 9, y + 29, 5, 3, "#1d1626");
      p(x + 11, y - 1, 9, 2, "#1d1626");
      p(x + 12, y - 2, 7, 1, "#9aa3b5");
      break;
    case "butts":
      for (const [bx, by] of [
        [2, 4],
        [9, 10],
        [15, 3],
        [22, 12],
        [27, 6],
      ] as const) {
        p(x + bx, y + by, 3, 1, "#f4f1ea");
        p(x + bx + 3, y + by, 1, 1, "#e07a3d");
      }
      p(x + 18, y + 8, 4, 3, "#c9ccd2");
      p(x + 19, y + 9, 2, 1, "#ef4444");
      break;
    case "cabinet":
    case "rack":
      break;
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

const COUNT_DOTS: [keyof RoomCounts, string][] = [
  ["working", "#5ee0a0"],
  ["waiting", "#8ebfff"],
  ["blocked", "#ff6d6d"],
];

// The smallest canvas text anyone has to read: the name-tag size, which
// never drops under 9.5 CSS pixels however far the map is zoomed out.
export function labelPx(s: number, dpr: number, base = 5.2): number {
  return Math.round(Math.max(base * s, 9.5 * dpr));
}

// Room plaques, with live counts beside the name: colored dots for the
// bots working, waiting and blocked in a team room, or how many are in a
// shared room right now.
export function drawSigns(
  ctx: CanvasRenderingContext2D,
  p: Pen,
  world: World,
  s: number,
  font: string,
  dpr: number,
  live?: Map<number, RoomCounts>,
) {
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  const namePx = labelPx(s, dpr, 7);
  const chipPx = labelPx(s, dpr, 6);
  const nameFont = `700 ${namePx}px ${font}`;
  const chipFont = `700 ${chipPx}px ${font}`;
  // The plaque grows with the text when the map is zoomed far out.
  const half = Math.max(6, Math.ceil(namePx / s / 2) + 2);
  world.rooms.forEach((room, index) => {
    if (room.kind === "hall") return;
    const yard = room.kind === "yard";
    const cx = (room.x + Math.min(room.w, yard ? 8 : room.w) / 2) * TILE;
    const cy = yard ? room.y * TILE + 9 : (room.y - 1) * TILE + 8;
    const counts = live?.get(index);
    const chips: [string, string][] = [];
    if (counts) {
      if (room.kind === "team") {
        for (const [key, color] of COUNT_DOTS) {
          if (counts[key] > 0) chips.push([String(counts[key]), color]);
        }
      } else if (counts.here > 0) {
        chips.push([String(counts.here), "#f4f1ea"]);
      }
    }
    const maxW = (room.w - 1) * TILE * s;
    let label = room.name;
    ctx.font = chipFont;
    const chipWidths = chips.map(([n]) => 4 + ctx.measureText(n).width / s + 2);
    const chipsW = chips.length
      ? chipWidths.reduce((sum, w) => sum + w, 0) + 2
      : 0;
    ctx.font = nameFont;
    while (
      label.length > 3 &&
      ctx.measureText(label).width + chipsW * s > maxW - 10 * s
    ) {
      label = `${label.slice(0, -2)}…`;
    }
    const textW = ctx.measureText(label).width / s;
    const tw = textW + 10 + chipsW;
    const bg = yard ? "#8a5a2c" : "#221a33";
    const left = cx - tw / 2;
    p(left - 1, cy - half - 1, tw + 2, half * 2 + 2, "rgba(0,0,0,.25)");
    p(left, cy - half, tw, half * 2, bg);
    p(left, cy - half, tw, 1, "rgba(255,255,255,.18)");
    p(left, cy + half - 1, tw, 1, room.accent);
    if (yard) p(cx - 1, cy + half, 2, 8, "#6b4422");
    ctx.fillStyle = yard ? "#fff3d6" : "#ffffff";
    ctx.textAlign = "left";
    ctx.fillText(label, Math.round((left + 5) * s), Math.round((cy - 0.3) * s));
    let chipX = left + 5 + textW + 4;
    ctx.font = chipFont;
    chips.forEach(([n, color], i) => {
      p(chipX, cy - 1.5, 3, 3, color);
      ctx.fillStyle = color;
      ctx.fillText(n, Math.round((chipX + 4) * s), Math.round((cy - 0.3) * s));
      chipX += chipWidths[i] ?? 9;
    });
    ctx.textAlign = "center";
  });
  ctx.textAlign = "start";
}

export function drawStaticWorld(
  ctx: CanvasRenderingContext2D,
  world: World,
  s: number,
  night: boolean,
) {
  const p = penFor(ctx, s);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  for (let cy = 0; cy < world.rows; cy++) {
    for (let cx = 0; cx < world.cols; cx++) {
      const i = cy * world.cols + cx;
      const kind = world.cell[i];
      if (kind === CELL_FLOOR) {
        const roomIndex = world.roomOf[i] ?? -1;
        const accent =
          roomIndex >= 0
            ? (world.rooms[roomIndex]?.accent ?? "#9aa7c7")
            : "#9aa7c7";
        floorTile(p, world.floor[i] ?? "hall", accent, cx, cy);
        const above = i - world.cols;
        if (cy > 0 && world.cell[above] === CELL_WALL) {
          p(cx * TILE, cy * TILE, TILE, 3, "rgba(30,20,50,.16)");
        }
      } else if (kind === CELL_WALL) {
        wallTile(p, world, cx, cy);
      } else if (kind === CELL_FENCE) {
        fenceTile(p, world, cx, cy);
      }
    }
  }
  courtLines(p, world);
  const ordered = [...world.furniture].sort(
    (a, b) =>
      (a.kind === "rug" ? -1 : 0) - (b.kind === "rug" ? -1 : 0) ||
      a.y + a.h - (b.y + b.h),
  );
  for (const f of ordered) {
    const roomIndex = world.roomOf[f.y * world.cols + f.x] ?? -1;
    furnitureSprite(
      p,
      f,
      roomIndex >= 0 ? world.rooms[roomIndex] : undefined,
      night,
    );
  }
  // Night falls on the whole office, deeper out in the yard; the frame
  // draws lit screens and desk lamps over it.
  if (night) {
    p(0, 0, world.cols * TILE, world.rows * TILE, "rgba(18,16,62,.3)");
    const yard = world.rooms.find((r) => r.kind === "yard");
    if (yard) {
      p(
        0,
        yard.y * TILE,
        world.cols * TILE,
        (world.rows - yard.y) * TILE,
        "rgba(12,14,52,.22)",
      );
    }
  }
}
