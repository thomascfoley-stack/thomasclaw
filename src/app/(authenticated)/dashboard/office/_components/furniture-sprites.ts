import { drawFrame, drawSprite, pick } from "./atlas";
import { TILE, type Furniture, type Room } from "./world-layout";
import type { Pen } from "./world-tiles";

// Every piece of furniture on the map, placed from the sprite atlas into
// the static layer. The layout says what stands where; this file says
// which sprite that is, and gives each desk, chair, plant and bed a look
// that stays the same on every load.

const WOODS = [undefined, "walnut", "ash"] as const;
const SEATS = [undefined, "rust", "sage"] as const;
const SOFAS = [undefined, "teal", "sage"] as const;
const BEDS = [undefined, "teal", "rust", "sage"] as const;
const PLANTS = [
  ["plant-tall", undefined],
  ["plant-fern", undefined],
  ["plant-tall", "teal"],
  ["plant-fern", "teal"],
] as const;
const DESK_ITEMS = [
  ["desk-lamp", undefined],
  ["plant-small", undefined],
  ["desk-lamp", "teal"],
  ["plant-small", "teal"],
] as const;

export type DeskLook = {
  wood: string | undefined;
  chair: string | undefined;
  item: readonly [string, string | undefined];
};

export function deskLook(x: number, y: number): DeskLook {
  const key = `${x},${y}`;
  return {
    wood: pick(WOODS, `wood:${key}`),
    chair: pick(SEATS, `seat:${key}`),
    item: pick(DESK_ITEMS, `item:${key}`) ?? DESK_ITEMS[0],
  };
}

export function couchLook(x: number, y: number): string | undefined {
  return pick(SOFAS, `sofa:${x},${y}`);
}

// A desk with what stands on it, its screen lit or dark. The frame draws
// it again, lit, while its agent is at work.
export function drawDesk(
  ctx: CanvasRenderingContext2D,
  s: number,
  tx: number,
  ty: number,
  lit: boolean,
) {
  const look = deskLook(tx, ty);
  const x = tx * TILE;
  const y = ty * TILE;
  drawSprite(ctx, s, "desk", x, y, { variant: look.wood, off: !lit });
  drawSprite(ctx, s, look.item[0], x, y, { variant: look.item[1], off: !lit });
}

export function drawDeskChair(
  ctx: CanvasRenderingContext2D,
  s: number,
  tx: number,
  ty: number,
) {
  drawSprite(ctx, s, "chair", (tx + 1) * TILE, (ty + 1) * TILE, {
    variant: deskLook(tx, ty).chair,
  });
}

export function furnitureSprite(
  ctx: CanvasRenderingContext2D,
  s: number,
  p: Pen,
  f: Furniture,
  room: Room | undefined,
) {
  const x = f.x * TILE;
  const y = f.y * TILE;
  const w = f.w * TILE;
  const h = f.h * TILE;
  const key = `${f.x},${f.y}`;
  const sprite = (name: string, dx = 0, dy = 0, variant?: string) =>
    drawSprite(ctx, s, name, x + dx, y + dy, { variant });
  switch (f.kind) {
    case "desk":
      drawDesk(ctx, s, f.x, f.y, false);
      drawDeskChair(ctx, s, f.x, f.y);
      break;
    case "plant": {
      const [name, variant] = pick(PLANTS, `plant:${key}`) ?? PLANTS[0];
      sprite(name, 0, 0, variant);
      break;
    }
    case "bed":
      sprite("bed", 0, 0, pick(BEDS, `bed:${key}`));
      break;
    case "nightstand":
      sprite("library-side-table");
      break;
    case "couch":
      sprite("break-couch-back", 0, 0, couchLook(f.x, f.y));
      break;
    case "tv":
      drawSprite(ctx, s, "break-tv", x + (w - 32) / 2, y, { frame: "idle-0" });
      break;
    case "rug":
      if (room?.kind === "nap") {
        const count = Math.max(1, Math.floor(f.w / 3));
        const left = x + (w - count * 48) / 2;
        for (let i = 0; i < count; i++) {
          drawFrame(
            ctx,
            s,
            "rug@teal/default",
            left + i * 48,
            y + (h - 32) / 2,
          );
        }
      } else {
        drawFrame(
          ctx,
          s,
          "library-rug@rust/default",
          x + (w - 80) / 2,
          y + (h - 48) / 2,
        );
      }
      break;
    case "counter": {
      const sink = f.w >= 4 ? f.w - 3 : -1;
      for (let i = 0; i < f.w; i++) {
        if (i === sink) {
          sprite("kitchen-counter-sink", i * TILE);
          i += 1;
        } else {
          sprite("kitchen-counter", i * TILE);
        }
      }
      if (f.w >= 6) sprite("kitchen-microwave", 3 * TILE);
      break;
    }
    case "coffee":
      drawSprite(ctx, s, "kitchen-coffee", x, y, { frame: "steam-0" });
      break;
    case "fridge":
      sprite(
        "kitchen-fridge",
        0,
        0,
        pick([undefined, "teal"], `fridge:${key}`),
      );
      break;
    case "table":
      drawFrame(ctx, s, "break-coffee-table@oak/default", x, y + 4);
      drawFrame(ctx, s, "kitchen-fruit-bowl/default", x + 8, y + 2);
      break;
    case "stool":
      sprite("chair-front", 0, 0, pick(SEATS, `stool:${key}`));
      break;
    case "stall":
      sprite("bath-stall");
      break;
    case "sink":
      sprite("bath-sink");
      break;
    case "tree":
      sprite(
        "park-tree",
        0,
        TILE,
        pick([undefined, "dark", undefined], `tree:${key}`),
      );
      break;
    case "bench":
      sprite("street-bench");
      break;
    case "flowers":
      drawSprite(ctx, s, "park-flowers", x, y, {
        frame: f.x % 2 ? "1" : "0",
      });
      break;
    case "reception":
      sprite("lobby-reception", 0, -TILE);
      break;
    case "cooler":
      drawSprite(ctx, s, "kitchen-cooler", x, y, { frame: "bubble-0" });
      break;
    case "bookshelf":
      sprite("bookshelf", 0, 0, pick([undefined, "oak"], `shelf:${key}`));
      break;
    case "net":
      p(x + 6, y - 4, 4, h + 8, "#1c1727");
      p(x + 7, y - 3, 2, h + 6, "#8f95a3");
      for (let i = 0; i < h; i += 3) p(x + 5, y + i, 6, 1, "#d0d3d9");
      p(x + 5, y, 6, 1, "#fbf6ea");
      break;
    case "mat":
      sprite("lobby-doormat");
      break;
    case "dumpster":
      sprite("dumpster");
      break;
    case "butts":
      for (const [bx, by] of [
        [2, 4],
        [9, 10],
        [15, 3],
        [22, 12],
        [27, 6],
      ] as const) {
        p(x + bx, y + by, 3, 1, "#fbf6ea");
        p(x + bx + 3, y + by, 1, 1, "#e48f5f");
      }
      break;
    case "window":
    case "cabinet":
    case "rack":
      break;
  }
}
