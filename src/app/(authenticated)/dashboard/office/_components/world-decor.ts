import { hashString } from "./office-model";
import { CELL_FLOOR, CELL_WALL } from "./world-cells";
import type {
  FloorStyle,
  FurnitureKind,
  Pt,
  Room,
  World,
} from "./world-layout";

// Dresses the finished office: shelves, lamps, rugs, pictures on the walls,
// a garden out back. Nothing here may get in anyone's way, so a piece that
// stands on the floor is only kept when every tile that could be walked to
// before can still be walked to after.

// Lies flat on the floor: can go under feet and under other furniture.
const FLAT = new Set<FurnitureKind>([
  "rug",
  "mat",
  "runner",
  "butts",
  "flowers",
]);

type Options = {
  solid?: boolean;
  accent?: string;
  variant?: number;
  on?: FloorStyle;
};

export function decorate(world: World, doors: Pt[]) {
  const { cols, rows, cell, walk, furniture } = world;
  const size = cols * rows;
  const at = (x: number, y: number) => y * cols + x;
  const inside = (x: number, y: number) =>
    x >= 0 && y >= 0 && x < cols && y < rows;

  const taken = new Uint8Array(size);
  const reserved = new Uint8Array(size);
  const take = (x: number, y: number) => {
    if (inside(x, y)) taken[at(x, y)] = 1;
  };
  const reserve = (t: Pt) => {
    if (inside(t.x, t.y)) reserved[at(t.x, t.y)] = 1;
  };
  for (const f of furniture) {
    if (FLAT.has(f.kind)) continue;
    for (let y = f.y; y < f.y + f.h; y++) {
      for (let x = f.x; x < f.x + f.w; x++) take(x, y);
    }
  }
  for (const st of world.stations.values()) {
    reserve(st.stand);
    if (st.seat) {
      reserve(st.seat.tile);
      take(st.seat.tile.x, st.seat.tile.y);
      take(st.seat.tile.x + 1, st.seat.tile.y);
    }
  }
  for (const list of Object.values(world.spots)) {
    for (const s of list) reserve(s.tile);
  }
  reserve(world.spawn.tile);
  for (const d of doors) {
    reserve(d);
    reserve({ x: d.x, y: d.y - 1 });
    reserve({ x: d.x, y: d.y + 1 });
  }

  const queue = new Int32Array(size);
  const seen = new Uint8Array(size);
  const reach = (): number => {
    seen.fill(0);
    const start = at(world.spawn.tile.x, world.spawn.tile.y);
    if (walk[start] !== 1) return 0;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    seen[start] = 1;
    while (head < tail) {
      const index = queue[head++]!;
      const x = index % cols;
      const next = [
        x > 0 ? index - 1 : -1,
        x < cols - 1 ? index + 1 : -1,
        index - cols,
        index + cols,
      ];
      for (const n of next) {
        if (n < 0 || n >= size || seen[n] === 1 || walk[n] !== 1) continue;
        seen[n] = 1;
        queue[tail++] = n;
      }
    }
    return tail;
  };
  let open = reach();

  const place = (
    kind: FurnitureKind,
    x: number,
    y: number,
    w = 1,
    h = 1,
    options: Options = {},
  ): boolean => {
    if (w < 1 || h < 1) return false;
    const flat = FLAT.has(kind);
    const solid = !flat && (options.solid ?? true);
    const tiles: number[] = [];
    for (let cy = y; cy < y + h; cy++) {
      for (let cx = x; cx < x + w; cx++) {
        if (!inside(cx, cy)) return false;
        const i = at(cx, cy);
        if (cell[i] !== CELL_FLOOR || taken[i] === 1) return false;
        if (!flat && reserved[i] === 1) return false;
        if (options.on && world.floor[i] !== options.on) return false;
        tiles.push(i);
      }
    }
    if (solid) {
      const lost = tiles.filter((i) => walk[i] === 1);
      for (const i of lost) walk[i] = 0;
      const now = reach();
      if (now !== open - lost.length) {
        for (const i of lost) walk[i] = 1;
        return false;
      }
      open = now;
    }
    if (!flat) for (const i of tiles) taken[i] = 1;
    furniture.push({
      kind,
      x,
      y,
      w,
      h,
      solid,
      accent: options.accent,
      variant: options.variant,
    });
    return true;
  };

  // Something on a wall: the wall tile must face a floor below it.
  const hang = (
    kind: FurnitureKind,
    x: number,
    y: number,
    w = 1,
    variant = 0,
  ): boolean => {
    for (let cx = x - 1; cx <= x + w; cx++) {
      if (!inside(cx, y) || !inside(cx, y + 1)) return false;
      if (taken[at(cx, y)] === 1) return false;
      if (cx < x || cx >= x + w) continue;
      if (cell[at(cx, y)] !== CELL_WALL) return false;
      if (cell[at(cx, y + 1)] !== CELL_FLOOR) return false;
    }
    for (let cx = x; cx < x + w; cx++) taken[at(cx, y)] = 1;
    furniture.push({ kind, x, y, w, h: 1, solid: false, variant });
    return true;
  };

  // The room's name plate hangs over the middle of its top wall.
  const underSign = (room: Room, x: number, w = 1) => {
    const mid = room.x + room.w / 2;
    return x + w > mid - 2.5 && x < mid + 2.5;
  };

  world.rooms.forEach((room) => {
    const seed = hashString(room.name);
    const left = room.x;
    const right = room.x + room.w - 1;
    const top = room.y;
    const bottom = room.y + room.h - 1;
    switch (room.kind) {
      case "team": {
        let hung = 0;
        for (let x = left + 1; x < right; x++) {
          if (underSign(room, x)) continue;
          const wide =
            hung % 3 === 2 &&
            !underSign(room, x, 2) &&
            hang("board", x, top - 1, 2, seed + hung);
          if (
            wide ||
            hang(hung === 1 ? "clock" : "painting", x, top - 1, 1, seed + hung)
          ) {
            hung += 1;
            x += wide ? 3 : 2;
          }
        }
        place("bookshelf", left + 1, top, 2);
        place(seed % 2 ? "printer" : "cooler", right - 1, top);
        place("lamp", left, bottom);
        place("plant", right, bottom);
        place("shelf", left, top + 2);
        place("bin", right, top + 2);
        place("rug", left + 2, bottom - 1, room.w - 4, 2, {
          accent: room.accent,
        });
        break;
      }
      case "lobby":
        hang("painting", right - 1, top - 1, 1, seed);
        place("rug", left + 1, top + 3, room.w - 2, 2, { accent: "#c7673f" });
        place("armchair", left, top + 3, 1, 1, { variant: 0 });
        place("sidetable", left, top + 4);
        place("armchair", right, top + 4, 1, 1, { variant: 1 });
        place("lamp", left, bottom);
        place("bookshelf", right - 2, top, 2);
        break;
      case "kitchen":
        furniture.push({
          kind: "microwave",
          x: left + 3,
          y: top,
          w: 1,
          h: 1,
          solid: false,
        });
        hang("window", right - 3, top - 1, 2);
        place("vending", right - 1, top);
        place("bin", right, top + 2);
        if (room.w >= 13) {
          place("table", left + 8, top + 2, 2, 2);
          place("stool", left + 7, top + 3, 1, 1, { solid: false });
          place("stool", left + 10, top + 2, 1, 1, { solid: false });
        }
        if (room.w >= 17) place("plant", right, bottom);
        break;
      case "lounge":
        hang("painting", right - 1, top - 1, 1, seed);
        if (room.w >= 16) hang("painting", right - 4, top - 1, 1, seed + 1);
        place("lamp", left, top);
        place("sidetable", left + 4, top + 2, 2);
        place("armchair", left, top + 3, 1, 1, { variant: 0 });
        place("plant", left, bottom);
        if (room.w >= 14) {
          place("bookshelf", left + 8, top, 2);
          place("gametable", left + 11, top + 2, 2);
          place("armchair", right, top + 2, 1, 1, { variant: 1 });
        }
        if (room.w >= 18) {
          place("rug", left + 14, top + 2, room.w - 16, 3, {
            accent: "#5c8fb8",
          });
          place("couch", left + 14, bottom - 1, 3, 1, { solid: false });
          place("lamp", right, bottom);
        }
        break;
      case "nap":
        place("plant", left, bottom);
        place("sidetable", right, bottom);
        place("lamp", right, top);
        break;
      case "bath":
        place("plant", left, bottom);
        place("bin", right, top + 2);
        break;
      case "hall":
        if (room.w > room.h) {
          place("runner", left + 3, top, room.w - 6, room.h);
          place("plant", right, top);
          let n = 0;
          for (let x = left + 5; x < right - 1; x += 6) {
            if (hang("painting", x, top - 1, 1, seed + x + n)) n += 1;
          }
        }
        break;
      case "yard": {
        const gate = doors
          .filter((d) => d.y === top - 1)
          .reduce((min, d) => Math.min(min, d.x), Infinity);
        if (!Number.isFinite(gate)) break;
        let courtLeft = right + 1;
        for (let x = left; x <= right; x++) {
          if (world.floor[at(x, top + 1)] === "court") {
            courtLeft = x;
            break;
          }
        }
        const pave = (x: number, y: number) => {
          if (inside(x, y) && world.floor[at(x, y)] === "grass") {
            world.floor[at(x, y)] = "path";
          }
        };
        for (let y = top; y <= top + 4; y++) {
          pave(gate, y);
          pave(gate + 1, y);
        }
        for (let x = 5; x < courtLeft - 1; x++) pave(x, top + 4);
        const grass: Options = { on: "grass" };
        place("lamppost", gate - 1, top + 1, 1, 1, grass);
        place("lamppost", gate + 2, top + 3, 1, 1, grass);
        place("pond", gate - 7, top + 1, 3, 2, grass);
        place("picnic", gate + 4, top + 1, 2, 2, grass);
        place("planter", gate - 5, top + 6, 2, 1, grass);
        place("planter", gate + 4, top + 6, 2, 1, grass);
        place("picnic", gate + 9, top + 6, 2, 2, grass);
        place("rock", gate - 3, top + 7, 1, 1, grass);
        place("lamppost", 11, top + 6, 1, 1, grass);
        for (let x = 10; x < right; x += 3 + ((seed + x) % 3)) {
          if (Math.abs(x - gate) < 3) continue;
          place((seed + x) % 4 === 0 ? "flowers" : "bush", x, top, 1, 1, grass);
        }
        break;
      }
    }
  });
}
