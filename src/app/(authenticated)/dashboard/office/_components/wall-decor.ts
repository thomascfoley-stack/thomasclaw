import { drawSprite } from "./atlas";
import { CELL_WALL, TILE, type Room, type World } from "./world-layout";

// What hangs on the wall behind each room, wherever the windows, the room
// sign and the tall furniture leave a gap: a whiteboard and a clock in a
// team room, shelves in the kitchen, posters in the lounge.

type Item = { sprite: string; w: number };

const DECOR: Partial<Record<Room["kind"], Item[]>> = {
  team: [
    { sprite: "whiteboard", w: 2 },
    { sprite: "wall-clock", w: 1 },
    { sprite: "art-frame", w: 1 },
  ],
  lobby: [
    { sprite: "art-frame", w: 1 },
    { sprite: "wall-clock", w: 1 },
  ],
  kitchen: [
    { sprite: "kitchen-cabinet", w: 2 },
    { sprite: "kitchen-shelf", w: 2 },
    { sprite: "wall-clock", w: 1 },
  ],
  lounge: [
    { sprite: "break-poster", w: 1 },
    { sprite: "break-dartboard", w: 1 },
    { sprite: "art-frame", w: 1 },
  ],
  nap: [{ sprite: "art-frame", w: 1 }],
};

export function wallDecor(
  ctx: CanvasRenderingContext2D,
  world: World,
  s: number,
) {
  for (const room of world.rooms) {
    const items = DECOR[room.kind];
    const wy = room.y - 1;
    if (!items || wy < 0) continue;
    const taken = new Set<number>();
    for (const f of world.furniture) {
      const onWall = f.kind === "window" && f.y === wy;
      const tall =
        f.y === room.y &&
        f.kind !== "rug" &&
        f.kind !== "mat" &&
        f.kind !== "counter" &&
        f.sprite !== "kitchen-kettle";
      if (!onWall && !tall) continue;
      for (let i = 0; i < f.w; i++) taken.add(f.x + i);
    }
    // The room sign hangs in the middle of this wall.
    const mid = room.x + room.w / 2;
    const half = Math.min(room.w / 2, 2 + room.name.length * 0.25);
    for (let cx = Math.floor(mid - half); cx <= Math.ceil(mid + half); cx++) {
      taken.add(cx);
    }
    let next = 0;
    for (let cx = room.x + 1; cx < room.x + room.w - 1; cx++) {
      const item = items[next];
      if (!item) break;
      let free = cx + item.w <= room.x + room.w - 1;
      for (let i = 0; i < item.w && free; i++) {
        free =
          !taken.has(cx + i) &&
          world.cell[wy * world.cols + cx + i] === CELL_WALL;
      }
      if (!free) continue;
      drawSprite(ctx, s, item.sprite, cx * TILE, wy * TILE);
      next += 1;
      cx += item.w;
    }
  }
}
