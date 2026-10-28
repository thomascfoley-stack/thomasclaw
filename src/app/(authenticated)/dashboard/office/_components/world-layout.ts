import { roomTheme } from "./office-model";

// The office as a top-down tile map, Gather style: one carpeted room per
// team with a desk per bot, corridors and a hallway joining them, a row of
// shared rooms (lobby, kitchen, lounge, bathroom, nap room) and a backyard
// with a tennis court. Built from the team list alone, so it only changes
// when a team or a bot comes or goes.

export const TILE = 16;

export type Pt = { x: number; y: number };
export type Dir = "down" | "up" | "left" | "right";
export type FloorStyle =
  | "carpet"
  | "hall"
  | "lobby"
  | "kitchen"
  | "lounge"
  | "bath"
  | "nap"
  | "grass"
  | "court";
export type RoomKind =
  | "team"
  | "hall"
  | "lobby"
  | "kitchen"
  | "lounge"
  | "bath"
  | "nap"
  | "yard";

export type Room = {
  kind: RoomKind;
  name: string;
  subtitle: string | null;
  x: number;
  y: number;
  w: number;
  h: number;
  floor: FloorStyle;
  accent: string;
};

export type FurnitureKind =
  | "desk"
  | "plant"
  | "bed"
  | "nightstand"
  | "couch"
  | "tv"
  | "rug"
  | "counter"
  | "coffee"
  | "fridge"
  | "table"
  | "stool"
  | "stall"
  | "sink"
  | "tree"
  | "bench"
  | "flowers"
  | "reception"
  | "cooler"
  | "bookshelf"
  | "net"
  | "mat"
  | "cabinet"
  | "rack";

export type Furniture = {
  kind: FurnitureKind;
  x: number;
  y: number;
  w: number;
  h: number;
  solid: boolean;
  accent?: string;
};

export type SpotPose = "sit" | "stand" | "sleep" | "tennis";
export type Spot = {
  key: string;
  tile: Pt;
  px: Pt;
  face: Dir;
  pose: SpotPose;
  back?: string;
};

export type StationKind = "desk" | "cabinet" | "rack";
// Where a bot lives on the map: a desk with a seat for an agent, a file
// cabinet for a scheduled task, a data rack for an Assistant source.
// `stand` is the tile the player walks to when visiting it.
export type Station = {
  botId: string;
  kind: StationKind;
  x: number;
  y: number;
  w: number;
  seat: Spot | null;
  stand: Pt;
};

export type Member = { id: string; kind: StationKind };
export type TeamGroup = {
  team: string;
  source: "app" | "feed";
  members: Member[];
};

export const CELL_WALL = 1;
export const CELL_FLOOR = 2;
export const CELL_FENCE = 3;

export type World = {
  cols: number;
  rows: number;
  cell: Uint8Array;
  floor: (FloorStyle | null)[];
  roomOf: Int16Array;
  walk: Uint8Array;
  rooms: Room[];
  furniture: Furniture[];
  stations: Map<string, Station>;
  spots: {
    beds: Spot[];
    coffee: Spot[];
    lounge: Spot[];
    bath: Spot[];
    bench: Spot[];
    court: Spot[];
    stroll: Spot[];
  };
  spawn: Spot;
};

const COLS = 52;
const HALL_W = 3;
const ROOM_X0 = HALL_W + 2;
const SPAN = COLS - 1 - ROOM_X0;
const CORRIDOR_H = 3;
const AMENITY_H = 7;
const YARD_H = 13;
const PER_ROW = 4;
const PITCH = 4;
const FIXTURE_PITCH = 3;
const COUCH_BACK = "#8e3b46";

// Desks sit in rows of up to four; cabinets and racks line up in rows of
// their own above them, against the wall.
function teamRoomSize(members: Member[]) {
  const agents = members.filter((m) => m.kind === "desk").length;
  const fixtures = members.length - agents;
  const c = Math.min(PER_ROW, Math.max(1, agents));
  const r = agents ? Math.ceil(agents / c) : 0;
  const w = Math.max(
    9,
    agents ? c * PITCH + 1 : 0,
    fixtures ? Math.min(fixtures, 5) * FIXTURE_PITCH + 1 : 0,
  );
  const fc = Math.max(1, Math.floor((w - 1) / FIXTURE_PITCH));
  const fr = fixtures ? Math.ceil(fixtures / fc) : 0;
  return { c, r, fc, fr, w, h: fr * 2 + r * 3 + 2 };
}

function spot(
  key: string,
  x: number,
  y: number,
  face: Dir,
  pose: SpotPose,
  px?: Pt,
  back?: string,
): Spot {
  return {
    key,
    tile: { x, y },
    px: px ?? { x: x * TILE + 8, y: y * TILE + 13 },
    face,
    pose,
    back,
  };
}

// Layout key <-> groups, so the map can be memoized on a plain string.
export function layoutKeyOf(groups: TeamGroup[]): string {
  return groups
    .map((g) =>
      [
        g.team,
        g.source,
        g.members.map((m) => `${m.kind}\u0003${m.id}`).join("\u0002"),
      ].join("\u0000"),
    )
    .join("\u0001");
}

export function groupsOfKey(key: string): TeamGroup[] {
  if (!key) return [];
  return key.split("\u0001").map((part) => {
    const [team = "", source = "app", ids = ""] = part.split("\u0000");
    return {
      team,
      source: source === "feed" ? "feed" : "app",
      members: ids
        ? ids.split("\u0002").map((m) => {
            const [kind = "desk", id = ""] = m.split("\u0003");
            return {
              id,
              kind: kind === "cabinet" || kind === "rack" ? kind : "desk",
            };
          })
        : [],
    };
  });
}

export function buildWorld(groups: TeamGroup[]): World {
  const sized = groups.map((g) => ({ g, ...teamRoomSize(g.members) }));
  const roomRows: (typeof sized)[] = [];
  let current: typeof sized = [];
  let used = 0;
  for (const s of sized) {
    const need = current.length ? used + 1 + s.w : s.w;
    if (current.length && need > SPAN) {
      roomRows.push(current);
      current = [s];
      used = s.w;
    } else {
      current.push(s);
      used = need;
    }
  }
  if (current.length) roomRows.push(current);

  type Placed = {
    s: (typeof sized)[number];
    x: number;
    y: number;
    w: number;
    h: number;
  };
  const placed: Placed[] = [];
  const corridors: number[] = [];
  let y = 1;
  for (const row of roomRows) {
    const height = Math.max(...row.map((r) => r.h));
    const width = row.reduce((n, r) => n + r.w, 0) + row.length - 1;
    const extra = SPAN - width;
    let x = ROOM_X0;
    row.forEach((r, i) => {
      const w =
        r.w + Math.floor(extra / row.length) + (i < extra % row.length ? 1 : 0);
      placed.push({ s: r, x, y, w, h: height });
      x += w + 1;
    });
    corridors.push(y + height + 1);
    y += height + 1 + CORRIDOR_H + 1;
  }
  if (corridors.length === 0) {
    corridors.push(1);
    y = 1 + CORRIDOR_H + 1;
  }

  const amenY = y;
  const buildingBottom = amenY + AMENITY_H;
  const yardTop = buildingBottom + 1;
  const rows = yardTop + YARD_H + 1;
  const cols = COLS;
  const size = cols * rows;
  const cell = new Uint8Array(size);
  const floor: (FloorStyle | null)[] = new Array<FloorStyle | null>(size).fill(
    null,
  );
  const roomOf = new Int16Array(size).fill(-1);
  const rooms: Room[] = [];
  const furniture: Furniture[] = [];
  const stations = new Map<string, Station>();
  const spots: World["spots"] = {
    beds: [],
    coffee: [],
    lounge: [],
    bath: [],
    bench: [],
    court: [],
    stroll: [],
  };
  const at = (cx: number, cy: number) => cy * cols + cx;

  for (let cy = 0; cy <= buildingBottom; cy++) {
    for (let cx = 0; cx < cols; cx++) cell[at(cx, cy)] = CELL_WALL;
  }
  for (let cy = yardTop; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      const edge = cx === 0 || cx === cols - 1 || cy === rows - 1;
      cell[at(cx, cy)] = edge ? CELL_FENCE : CELL_FLOOR;
      floor[at(cx, cy)] = "grass";
    }
  }

  const addRoom = (room: Room) => {
    const index = rooms.length;
    rooms.push(room);
    for (let cy = room.y; cy < room.y + room.h; cy++) {
      for (let cx = room.x; cx < room.x + room.w; cx++) {
        cell[at(cx, cy)] = CELL_FLOOR;
        floor[at(cx, cy)] = room.floor;
        roomOf[at(cx, cy)] = index;
      }
    }
    return index;
  };
  const door = (cx: number, cy: number, style: FloorStyle, width = 2) => {
    for (let i = 0; i < width; i++) {
      cell[at(cx + i, cy)] = CELL_FLOOR;
      floor[at(cx + i, cy)] = style;
    }
  };
  const put = (f: Furniture) => furniture.push(f);

  const lastCorridor = corridors[corridors.length - 1] ?? 1;
  addRoom({
    kind: "hall",
    name: "Hallway",
    subtitle: null,
    x: 1,
    y: 1,
    w: HALL_W,
    h: lastCorridor + CORRIDOR_H - 1,
    floor: "hall",
    accent: "#9aa7c7",
  });
  // Plants and a water cooler down the hallway spine, off the corridor rows.
  const corridorRows = new Set(
    corridors.flatMap((cy) => [cy - 1, cy, cy + 1, cy + 2, cy + 3]),
  );
  for (let cy = 2; cy < lastCorridor; cy += 5) {
    if (corridorRows.has(cy)) continue;
    put({
      kind: cy % 10 === 2 ? "plant" : "cooler",
      x: 1,
      y: cy,
      w: 1,
      h: 1,
      solid: true,
    });
  }
  for (const cy of corridors) {
    addRoom({
      kind: "hall",
      name: "Corridor",
      subtitle: null,
      x: 1,
      y: cy,
      w: cols - 2,
      h: CORRIDOR_H,
      floor: "hall",
      accent: "#9aa7c7",
    });
    spots.stroll.push(
      spot(`stroll:${cy}:a`, Math.floor(cols * 0.35), cy + 1, "right", "stand"),
      spot(`stroll:${cy}:b`, Math.floor(cols * 0.7), cy + 1, "left", "stand"),
    );
  }

  for (const p of placed) {
    const { g, c, fc } = p.s;
    const accent = roomTheme(g.team).accent;
    addRoom({
      kind: "team",
      name: g.team,
      subtitle: g.source === "feed" ? "feed" : null,
      x: p.x,
      y: p.y,
      w: p.w,
      h: p.h,
      floor: "carpet",
      accent,
    });
    door(p.x + Math.floor(p.w / 2) - 1, p.y + p.h, "hall");
    const fixtures = g.members.filter((m) => m.kind !== "desk");
    const agents = g.members.filter((m) => m.kind === "desk");
    const fixtureCols = Math.min(fc, Math.max(1, fixtures.length));
    const fixtureOffset = Math.floor(
      (p.w - (fixtureCols * FIXTURE_PITCH + 1)) / 2,
    );
    fixtures.forEach((m, i) => {
      const fx = p.x + 1 + fixtureOffset + (i % fixtureCols) * FIXTURE_PITCH;
      const fy = p.y + Math.floor(i / fixtureCols) * 2;
      put({ kind: m.kind, x: fx, y: fy, w: 2, h: 1, solid: true, accent });
      stations.set(m.id, {
        botId: m.id,
        kind: m.kind,
        x: fx,
        y: fy,
        w: 2,
        seat: null,
        stand: { x: fx, y: fy + 1 },
      });
    });
    const deskTop = p.y + 1 + Math.ceil(fixtures.length / fixtureCols) * 2;
    const offset = Math.floor((p.w - (c * PITCH + 1)) / 2);
    agents.forEach((m, i) => {
      const dx = p.x + 1 + offset + (i % c) * PITCH;
      const dy = deskTop + Math.floor(i / c) * 3;
      put({ kind: "desk", x: dx, y: dy, w: 2, h: 1, solid: true, accent });
      stations.set(m.id, {
        botId: m.id,
        kind: "desk",
        x: dx,
        y: dy,
        w: 2,
        seat: spot(
          `desk:${m.id}`,
          dx,
          dy + 1,
          "up",
          "sit",
          { x: (dx + 1) * TILE, y: (dy + 1) * TILE + 12 },
          "#4a3f63",
        ),
        stand: { x: dx + 1, y: dy + 1 },
      });
    });
    put({ kind: "plant", x: p.x, y: p.y, w: 1, h: 1, solid: true });
    put({ kind: "plant", x: p.x + p.w - 1, y: p.y, w: 1, h: 1, solid: true });
  }

  // Shared rooms along the bottom of the building.
  const widths = { lobby: 8, kitchen: 9, lounge: 11, bath: 6 };
  const napW =
    cols -
    2 -
    4 -
    (widths.lobby + widths.kitchen + widths.lounge + widths.bath);
  let ax = 1;
  const amenity = (
    kind: RoomKind,
    name: string,
    w: number,
    style: FloorStyle,
    accent: string,
    doorAt = Math.floor(w / 2) - 1,
  ) => {
    const room: Room = {
      kind,
      name,
      subtitle: null,
      x: ax,
      y: amenY,
      w,
      h: AMENITY_H,
      floor: style,
      accent,
    };
    addRoom(room);
    door(ax + doorAt, amenY - 1, "hall");
    ax += w + 1;
    return room;
  };

  const lobby = amenity("lobby", "Lobby", widths.lobby, "lobby", "#e2b15a");
  door(lobby.x + Math.floor(lobby.w / 2) - 1, buildingBottom, "lobby");
  put({
    kind: "reception",
    x: lobby.x + 2,
    y: lobby.y + 2,
    w: 3,
    h: 1,
    solid: true,
  });
  put({ kind: "plant", x: lobby.x, y: lobby.y, w: 1, h: 1, solid: true });
  put({
    kind: "plant",
    x: lobby.x + lobby.w - 1,
    y: lobby.y,
    w: 1,
    h: 1,
    solid: true,
  });
  put({
    kind: "cooler",
    x: lobby.x + lobby.w - 1,
    y: lobby.y + 3,
    w: 1,
    h: 1,
    solid: true,
  });
  put({
    kind: "mat",
    x: lobby.x + Math.floor(lobby.w / 2) - 1,
    y: lobby.y + lobby.h - 1,
    w: 2,
    h: 1,
    solid: false,
  });
  const spawn = spot(
    "spawn",
    lobby.x + Math.floor(lobby.w / 2),
    lobby.y + lobby.h - 2,
    "up",
    "stand",
  );

  const kitchen = amenity(
    "kitchen",
    "Kitchen",
    widths.kitchen,
    "kitchen",
    "#5ec2e0",
    widths.kitchen - 3,
  );
  put({
    kind: "counter",
    x: kitchen.x,
    y: kitchen.y,
    w: kitchen.w - 3,
    h: 1,
    solid: true,
  });
  put({
    kind: "coffee",
    x: kitchen.x + 1,
    y: kitchen.y,
    w: 1,
    h: 1,
    solid: true,
  });
  put({
    kind: "fridge",
    x: kitchen.x + kitchen.w - 1,
    y: kitchen.y,
    w: 1,
    h: 1,
    solid: true,
  });
  put({
    kind: "table",
    x: kitchen.x + 3,
    y: kitchen.y + 3,
    w: 2,
    h: 2,
    solid: true,
  });
  put({
    kind: "stool",
    x: kitchen.x + 2,
    y: kitchen.y + 3,
    w: 1,
    h: 1,
    solid: false,
  });
  put({
    kind: "stool",
    x: kitchen.x + 5,
    y: kitchen.y + 4,
    w: 1,
    h: 1,
    solid: false,
  });
  put({
    kind: "plant",
    x: kitchen.x,
    y: kitchen.y + kitchen.h - 1,
    w: 1,
    h: 1,
    solid: true,
  });
  for (let i = 0; i < 3; i++) {
    spots.coffee.push(
      spot(`coffee:${i}`, kitchen.x + i, kitchen.y + 1, "up", "stand"),
    );
  }
  spots.coffee.push(
    spot("coffee:stool:a", kitchen.x + 2, kitchen.y + 3, "right", "stand"),
  );
  spots.coffee.push(
    spot("coffee:stool:b", kitchen.x + 5, kitchen.y + 4, "left", "stand"),
  );

  const lounge = amenity(
    "lounge",
    "Lounge",
    widths.lounge,
    "lounge",
    "#e07a5f",
    widths.lounge - 3,
  );
  door(lounge.x + Math.floor(lounge.w / 2) - 1, buildingBottom, "lounge");
  put({ kind: "tv", x: lounge.x + 4, y: lounge.y, w: 3, h: 1, solid: true });
  put({
    kind: "bookshelf",
    x: lounge.x + 1,
    y: lounge.y,
    w: 2,
    h: 1,
    solid: true,
  });
  put({
    kind: "plant",
    x: lounge.x + lounge.w - 1,
    y: lounge.y,
    w: 1,
    h: 1,
    solid: true,
  });
  put({
    kind: "rug",
    x: lounge.x + 2,
    y: lounge.y + 2,
    w: 7,
    h: 3,
    solid: false,
  });
  for (const cx of [lounge.x + 2, lounge.x + 6]) {
    put({ kind: "couch", x: cx, y: lounge.y + 4, w: 3, h: 1, solid: false });
    for (let i = 0; i < 3; i++) {
      spots.lounge.push(
        spot(
          `lounge:${cx + i}`,
          cx + i,
          lounge.y + 4,
          "up",
          "sit",
          undefined,
          COUCH_BACK,
        ),
      );
    }
  }

  const bath = amenity("bath", "Bathroom", widths.bath, "bath", "#7fd1c7");
  for (let i = 0; i < 3; i++) {
    put({
      kind: "stall",
      x: bath.x + i * 2,
      y: bath.y,
      w: 1,
      h: 1,
      solid: true,
    });
    spots.bath.push(
      spot(`bath:${i}`, bath.x + i * 2, bath.y + 1, "up", "stand"),
    );
  }
  put({
    kind: "sink",
    x: bath.x + bath.w - 1,
    y: bath.y + 3,
    w: 1,
    h: 1,
    solid: true,
  });
  put({
    kind: "sink",
    x: bath.x + bath.w - 1,
    y: bath.y + 4,
    w: 1,
    h: 1,
    solid: true,
  });
  spots.bath.push(
    spot("bath:sink", bath.x + bath.w - 2, bath.y + 3, "right", "stand"),
  );

  const nap = amenity("nap", "Nap room", napW, "nap", "#b59cff");
  const beds = Math.floor((nap.w - 1) / 2);
  for (let i = 0; i < beds; i++) {
    const bx = nap.x + 1 + i * 2;
    put({ kind: "bed", x: bx, y: nap.y, w: 1, h: 2, solid: false });
    if (i < beds - 1) {
      put({ kind: "nightstand", x: bx + 1, y: nap.y, w: 1, h: 1, solid: true });
    }
    spots.beds.push(
      spot(`bed:${i}`, bx, nap.y + 1, "down", "sleep", {
        x: bx * TILE + 8,
        y: nap.y * TILE + 22,
      }),
    );
  }
  put({
    kind: "rug",
    x: nap.x + 2,
    y: nap.y + 4,
    w: nap.w - 4,
    h: 2,
    solid: false,
  });

  // Backyard.
  addRoom({
    kind: "yard",
    name: "Backyard",
    subtitle: null,
    x: 1,
    y: yardTop,
    w: cols - 2,
    h: YARD_H,
    floor: "grass",
    accent: "#7ed348",
  });
  put({ kind: "tree", x: 2, y: yardTop + 2, w: 2, h: 2, solid: true });
  put({ kind: "tree", x: 24, y: yardTop + 8, w: 2, h: 2, solid: true });
  put({ kind: "bench", x: 6, y: yardTop + 4, w: 2, h: 1, solid: false });
  spots.bench.push(
    spot("bench:0", 6, yardTop + 4, "down", "sit", {
      x: 6 * TILE + 8,
      y: (yardTop + 4) * TILE + 11,
    }),
  );
  spots.bench.push(
    spot("bench:1", 7, yardTop + 4, "down", "sit", {
      x: 7 * TILE + 8,
      y: (yardTop + 4) * TILE + 11,
    }),
  );
  for (const [fx, fy] of [
    [10, 2],
    [14, 9],
    [4, 8],
    [19, 3],
    [28, 5],
  ] as const) {
    put({ kind: "flowers", x: fx, y: yardTop + fy, w: 1, h: 1, solid: false });
  }
  const court = { x: cols - 2 - 17, y: yardTop + 2, w: 17, h: 9 };
  for (let cy = court.y; cy < court.y + court.h; cy++) {
    for (let cx = court.x; cx < court.x + court.w; cx++)
      floor[at(cx, cy)] = "court";
  }
  const netX = court.x + 8;
  put({
    kind: "net",
    x: netX,
    y: court.y + 1,
    w: 1,
    h: court.h - 2,
    solid: true,
  });
  const midY = court.y + 4;
  spots.court.push(spot("court:left", court.x + 3, midY, "right", "tennis"));
  spots.court.push(spot("court:right", court.x + 13, midY, "left", "tennis"));
  spots.stroll.push(
    spot("stroll:yard:a", 12, yardTop + 6, "down", "stand"),
    spot("stroll:yard:b", 18, yardTop + 9, "left", "stand"),
    spot("stroll:yard:c", 21, yardTop + 2, "right", "stand"),
  );

  const walk = new Uint8Array(size);
  for (let i = 0; i < size; i++) walk[i] = cell[i] === CELL_FLOOR ? 1 : 0;
  for (const f of furniture) {
    if (!f.solid) continue;
    for (let cy = f.y; cy < f.y + f.h; cy++) {
      for (let cx = f.x; cx < f.x + f.w; cx++) walk[at(cx, cy)] = 0;
    }
  }

  return {
    cols,
    rows,
    cell,
    floor,
    roomOf,
    walk,
    rooms,
    furniture,
    stations,
    spots,
    spawn,
  };
}

export function walkableAt(world: World, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= world.cols || y >= world.rows) return false;
  return world.walk[y * world.cols + x] === 1;
}

export function tileCenter(t: Pt): Pt {
  return { x: t.x * TILE + 8, y: t.y * TILE + 13 };
}

export function tileOf(p: Pt): Pt {
  return { x: Math.floor(p.x / TILE), y: Math.floor((p.y - 1) / TILE) };
}

// Breadth-first path over walkable tiles (4-neighbour), start excluded.
// `done` lets a caller stop next to a target instead of on it.
export function findPath(
  world: World,
  from: Pt,
  to: Pt,
  done: (t: Pt) => boolean = (t) => t.x === to.x && t.y === to.y,
): Pt[] | null {
  const { cols, rows } = world;
  const start = from.y * cols + from.x;
  const prev = new Int32Array(cols * rows).fill(-1);
  prev[start] = start;
  const queue = [start];
  // The array iterator also visits the tiles pushed while it runs.
  for (const index of queue) {
    const cx = index % cols;
    const cy = Math.floor(index / cols);
    if (done({ x: cx, y: cy })) {
      const path: Pt[] = [];
      for (let i = index; i !== start; i = prev[i]!) {
        path.push({ x: i % cols, y: Math.floor(i / cols) });
      }
      return path.reverse();
    }
    for (const [ox, oy] of [
      [0, 1],
      [1, 0],
      [0, -1],
      [-1, 0],
    ] as const) {
      const nx = cx + ox;
      const ny = cy + oy;
      if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
      const next = ny * cols + nx;
      if (prev[next] !== -1) continue;
      const target = nx === to.x && ny === to.y;
      if (!target && world.walk[next] !== 1) continue;
      prev[next] = index;
      queue.push(next);
    }
  }
  return null;
}
