import { hashString } from "./office-model";
import { CELL_OUT, TILE } from "./world-cells";
import type {
  FloorStyle,
  Furniture,
  FurnitureKind,
  Spot,
  Station,
  World,
} from "./world-layout";

// Sets the office in its grounds: a band of lawn around the building and
// the yard, with trees, shrubs and lamp posts along a path that runs round
// the outside. Nobody walks out here; it is there so the map never ends at
// a bare wall.

export const GROUNDS = { left: 3, right: 3, top: 3, bottom: 2 };

export function withGrounds(inner: World): World {
  const ox = GROUNDS.left;
  const oy = GROUNDS.top;
  const cols = inner.cols + GROUNDS.left + GROUNDS.right;
  const rows = inner.rows + GROUNDS.top + GROUNDS.bottom;
  const size = cols * rows;
  const cell = new Uint8Array(size).fill(CELL_OUT);
  const floor: (FloorStyle | null)[] = new Array<FloorStyle | null>(size).fill(
    "grass",
  );
  const roomOf = new Int16Array(size).fill(-1);
  const walk = new Uint8Array(size);
  for (let y = 0; y < inner.rows; y++) {
    for (let x = 0; x < inner.cols; x++) {
      const from = y * inner.cols + x;
      const to = (y + oy) * cols + x + ox;
      cell[to] = inner.cell[from] ?? CELL_OUT;
      floor[to] = inner.floor[from] ?? null;
      roomOf[to] = inner.roomOf[from] ?? -1;
      walk[to] = inner.walk[from] ?? 0;
    }
  }

  const moveSpot = (s: Spot): Spot => ({
    ...s,
    tile: { x: s.tile.x + ox, y: s.tile.y + oy },
    px: { x: s.px.x + ox * TILE, y: s.px.y + oy * TILE },
  });
  const moveAll = (list: Spot[]) => list.map(moveSpot);
  const stations = new Map<string, Station>();
  for (const [id, st] of inner.stations) {
    stations.set(id, {
      ...st,
      x: st.x + ox,
      y: st.y + oy,
      seat: st.seat ? moveSpot(st.seat) : null,
      stand: { x: st.stand.x + ox, y: st.stand.y + oy },
    });
  }
  const furniture: Furniture[] = inner.furniture.map((f) => ({
    ...f,
    x: f.x + ox,
    y: f.y + oy,
  }));

  for (let x = 0; x < cols; x++) {
    floor[x] = "path";
    floor[(rows - 1) * cols + x] = "path";
  }
  for (let y = 0; y < rows; y++) {
    floor[y * cols] = "path";
    floor[y * cols + cols - 1] = "path";
  }

  const plant = (kind: FurnitureKind, x: number, y: number, w = 1) =>
    furniture.push({ kind, x, y, w, h: w, solid: false });
  const small = (x: number, y: number, seed: number) => {
    const pick = seed % 5;
    if (pick === 4) return;
    plant(pick === 0 ? "flowers" : pick === 3 ? "rock" : "bush", x, y);
  };
  for (let x = 1, n = 0; x < cols - 2; n++) {
    const seed = hashString(`top:${n}`);
    if (n % 2 === 0) {
      plant("tree", x, 1, 2);
      x += 2;
    } else {
      if (n % 4 === 1) plant("lamppost", x + 1, 1);
      small(x, 2, seed);
      small(x + 2, 2, seed >>> 3);
      x += 3 + (seed % 2);
    }
  }
  for (const side of [1, cols - 3]) {
    const inward = side === 1 ? 2 : cols - 3;
    for (let y = 5, n = 0; y < rows - 4; n++) {
      const seed = hashString(`side:${side}:${n}`);
      if (n % 2 === 0) {
        plant("tree", side, y, 2);
        y += 3;
      } else {
        small(inward, y, seed);
        if (n % 4 === 1) plant("lamppost", inward === 2 ? 1 : cols - 2, y + 1);
        y += 2 + (seed % 2);
      }
    }
  }
  for (let x = 2, n = 0; x < cols - 2; n++) {
    const seed = hashString(`bottom:${n}`);
    small(x, rows - 2, seed);
    x += 2 + (seed % 3);
  }

  return {
    cols,
    rows,
    building: {
      x: inner.building.x + ox,
      y: inner.building.y + oy,
      w: inner.building.w,
      h: inner.building.h,
    },
    cell,
    floor,
    roomOf,
    walk,
    rooms: inner.rooms.map((r) => ({ ...r, x: r.x + ox, y: r.y + oy })),
    furniture,
    stations,
    spots: {
      beds: moveAll(inner.spots.beds),
      coffee: moveAll(inner.spots.coffee),
      lounge: moveAll(inner.spots.lounge),
      bath: moveAll(inner.spots.bath),
      bench: moveAll(inner.spots.bench),
      court: moveAll(inner.spots.court),
      stroll: moveAll(inner.spots.stroll),
      smoke: moveAll(inner.spots.smoke),
    },
    spawn: moveSpot(inner.spawn),
  };
}
