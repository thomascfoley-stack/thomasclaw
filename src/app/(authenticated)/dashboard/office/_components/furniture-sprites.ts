import { animFrame, drawFrame, drawSprite, pick } from "./atlas";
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
  lampsOn = false,
) {
  const look = deskLook(tx, ty);
  const x = tx * TILE;
  const y = ty * TILE;
  drawSprite(ctx, s, "desk", x, y, { variant: look.wood, off: !lit });
  drawSprite(ctx, s, look.item[0], x, y, {
    variant: look.item[1],
    off: !lampsOn,
  });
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

// Water with a soft shore on every open side, lily pads, and the ducks
// that bob on it.
export function drawPond(
  ctx: CanvasRenderingContext2D,
  s: number,
  f: Furniture,
  t: number,
) {
  const flow = `flow-${Math.floor(t / 700) % 4}`;
  for (let j = 0; j < f.h; j++) {
    for (let i = 0; i < f.w; i++) {
      const x = (f.x + i) * TILE;
      const y = (f.y + j) * TILE;
      drawSprite(ctx, s, "floor-water", x, y, { frame: flow });
      const edges = [
        j === 0 ? "n" : null,
        j === f.h - 1 ? "s" : null,
        i === f.w - 1 ? "e" : null,
        i === 0 ? "w" : null,
      ];
      for (const frame of edges) {
        if (frame) drawSprite(ctx, s, "fx-edge-water", x, y, { frame });
      }
    }
  }
  const pads: [number, number, string][] = [
    [1, 0, "0"],
    [f.w - 2, f.h - 1, "1"],
    [0, f.h - 1, "0"],
  ];
  for (const [i, j, frame] of pads) {
    drawSprite(ctx, s, "park-lilypads", (f.x + i) * TILE, (f.y + j) * TILE, {
      frame,
    });
  }
  const bob = `bob-${Math.floor(t / 500) % 3}`;
  const drift = Math.sin(t / 4000) * 10;
  drawSprite(
    ctx,
    s,
    "park-ducks",
    (f.x + f.w / 2 - 0.5) * TILE + drift,
    (f.y + 1) * TILE,
    { frame: bob },
  );
}

export function furnitureSprite(
  ctx: CanvasRenderingContext2D,
  s: number,
  p: Pen,
  f: Furniture,
  room: Room | undefined,
  lampsOn = false,
  // Animated pieces play from this clock; the static layer draws frame 0.
  t = 0,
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
      drawDesk(ctx, s, f.x, f.y, false, lampsOn);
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
      drawSprite(ctx, s, "break-tv", x + (w - 32) / 2, y, {
        frame: animFrame("break-tv", "idle", t / 2),
      });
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
      drawSprite(ctx, s, "kitchen-coffee", x, y, {
        frame: animFrame("kitchen-coffee", "steam", t),
      });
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
      drawSprite(ctx, s, "kitchen-cooler", x, y, {
        frame: animFrame("kitchen-cooler", "bubble", t / 2),
      });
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
    case "prop":
      if (f.sprite) {
        drawSprite(ctx, s, f.sprite, x, y, {
          variant: f.variant,
          frame: f.anim ? animFrame(f.sprite, f.anim, t) : undefined,
          off: !lampsOn,
        });
      }
      break;
    case "pond":
      drawPond(ctx, s, f, t);
      break;
    case "window":
    case "cabinet":
    case "rack":
      break;
  }
}

// Furniture that moves: the frame redraws these every tick.
export function isAnimated(f: Furniture): boolean {
  return (
    f.kind === "tv" ||
    f.kind === "coffee" ||
    f.kind === "cooler" ||
    f.kind === "pond" ||
    (f.kind === "prop" && !!f.anim)
  );
}

// Furniture a character can stand behind. Seats that face the viewer, beds
// and anything flat on the floor never hide anyone.
const FLAT = new Set<Furniture["kind"]>([
  "rug",
  "mat",
  "flowers",
  "butts",
  "window",
  "pond",
  "bed",
  "stool",
  "bench",
]);
const OPEN_SEATS = new Set([
  "lobby-couch",
  "owner-bench",
  "break-beanbag",
  "park-reeds",
]);

export function hidesWalkers(f: Furniture): boolean {
  if (FLAT.has(f.kind)) return false;
  return !(f.kind === "prop" && f.sprite && OPEN_SEATS.has(f.sprite));
}
