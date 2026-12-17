import { roomTheme } from "./office-model";

// The office as a top-down tile map, Gather style: a lobby, one carpeted
// room per team, and the kitchen, lounge, bathroom and nap room, packed
// into rows of a wide building with a hallway down the left and corridors
// between the rows, and a backyard with a tennis court below. The width is
// chosen so the whole office fits a wide frame. Built from the team list
// alone, so it only changes when a team or a bot comes or goes.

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
  | "window"
  | "dumpster"
  | "butts"
  | "cabinet"
  | "rack"
  // Any sprite from the atlas, named in `sprite`.
  | "prop"
  // Water in the backyard, with ducks on it.
  | "pond";

export type Furniture = {
  kind: FurnitureKind;
  x: number;
  y: number;
  w: number;
  h: number;
  solid: boolean;
  accent?: string;
  // For a prop: the atlas sprite, its colour variant, and the animation it
  // plays (frames `<anim>-0`, `<anim>-1`, ...).
  sprite?: string;
  variant?: string;
  anim?: string;
};

export type SpotPose = "sit" | "stand" | "sleep" | "tennis" | "smoke";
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

// `owner` is the desk a fixture belongs to (an agent's own scheduled
// task): it stands beside that desk instead of against the wall.
export type Member = { id: string; kind: StationKind; owner?: string };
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
    // Standing spots around the dumpster, nearest first.
    smoke: Spot[];
  };
  spawn: Spot;
};

const HALL_W = 2;
const ROOM_X0 = HALL_W + 2;
const CORRIDOR_H = 2;
// The wall behind every room is three tiles deep: its top, then a face two
// tiles tall, the way the art draws a back wall.
export const WALL_BACK = 3;
const SHARED_H = 6;
const YARD_H = 9;
const PER_ROW = 4;
const PITCH = 4;
// Cabinets and racks stand four tiles apart and three rows apart, so each
// one has room for its name underneath.
const FIXTURE_PITCH = 4;
const FIXTURE_ROW = 3;
const MAX_STRETCH = 6;
const STRETCHY = new Set<RoomKind>(["nap", "lounge", "kitchen"]);
const MAX_BEDS = 8;
const MAX_BAY_FIXTURES = 4;
const BAY_GAP = 2;
const BAY_ROW_W = 18;
const TARGET_ASPECT = 1.7;
const COUCH_BACK = "#8e3b46";

// A desk with the fixtures that belong to it standing right beside it.
type Bay = { desk: Member; fixtures: Member[]; w: number };

type Plan = {
  kind: RoomKind;
  name: string;
  w: number;
  h: number;
  group?: TeamGroup;
  c: number;
  fc: number;
  desks: Member[];
  // Fixtures against the wall: everything nobody in the room owns.
  loose: Member[];
  // Set when a desk in the room owns fixtures: rows of bays replace the
  // plain desk grid.
  bayRows: Bay[][] | null;
};

function bayRowWidth(row: Bay[]): number {
  return row.reduce((n, b) => n + b.w, 0) + BAY_GAP * (row.length - 1);
}

// Splits a room's members into desks, the fixtures each desk owns (up to
// four beside it) and the rest, and packs the bays into rows.
function arrange(g: TeamGroup): Pick<Plan, "desks" | "loose" | "bayRows"> {
  const desks = g.members.filter((m) => m.kind === "desk");
  const deskIds = new Set(desks.map((m) => m.id));
  const beside = new Map<string, Member[]>();
  const loose: Member[] = [];
  for (const m of g.members) {
    if (m.kind === "desk") continue;
    const owned =
      m.owner !== undefined && deskIds.has(m.owner)
        ? (beside.get(m.owner) ?? [])
        : null;
    if (m.owner === undefined || !owned || owned.length >= MAX_BAY_FIXTURES) {
      loose.push(m);
      continue;
    }
    owned.push(m);
    beside.set(m.owner, owned);
  }
  if (beside.size === 0) return { desks, loose, bayRows: null };
  const bayRows: Bay[][] = [];
  let row: Bay[] = [];
  let used = 0;
  for (const desk of desks) {
    const fixtures = beside.get(desk.id) ?? [];
    const w = 2 + fixtures.length * 2;
    if (row.length && used + BAY_GAP + w > BAY_ROW_W) {
      bayRows.push(row);
      row = [];
      used = 0;
    }
    used += (row.length ? BAY_GAP : 0) + w;
    row.push({ desk, fixtures, w });
  }
  if (row.length) bayRows.push(row);
  return { desks, loose, bayRows };
}

// Desks sit in rows of up to four; cabinets and racks line up in rows of
// their own above them, against the wall. A fixture that belongs to a desk
// in the room stands beside that desk instead.
function teamPlan(g: TeamGroup): Plan {
  const { desks, loose, bayRows } = arrange(g);
  const agents = desks.length;
  const fixtures = loose.length;
  const c = Math.min(PER_ROW, Math.max(1, agents));
  const r = bayRows ? bayRows.length : agents ? Math.ceil(agents / c) : 0;
  const w = Math.max(
    9,
    bayRows
      ? Math.max(...bayRows.map(bayRowWidth)) + 3
      : agents
        ? c * PITCH + 1
        : 0,
    fixtures ? Math.min(fixtures, 5) * FIXTURE_PITCH + 1 : 0,
  );
  const fc = Math.max(1, Math.floor((w - 1) / FIXTURE_PITCH));
  const fr = fixtures ? Math.ceil(fixtures / fc) : 0;
  return {
    kind: "team",
    name: g.team,
    w,
    h: Math.max(4, fr * FIXTURE_ROW + r * 3 + 2),
    group: g,
    c,
    fc,
    desks,
    loose,
    bayRows,
  };
}

function shared(kind: RoomKind, name: string, w: number): Plan {
  return {
    kind,
    name,
    w,
    h: SHARED_H,
    c: 0,
    fc: 0,
    desks: [],
    loose: [],
    bayRows: null,
  };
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
        g.members
          .map((m) => `${m.kind}\u0003${m.id}\u0003${m.owner ?? ""}`)
          .join("\u0002"),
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
            const [kind = "desk", id = "", owner = ""] = m.split("\u0003");
            return {
              id,
              kind: kind === "cabinet" || kind === "rack" ? kind : "desk",
              ...(owner ? { owner } : {}),
            };
          })
        : [],
    };
  });
}

type Placed = { plan: Plan; x: number; y: number; w: number; h: number };
type Packed = { cols: number; rows: Placed[][]; waste: number };

// First-fit packing: each room goes into the first row with space for it,
// so the small shared rooms fill gaps beside the big team rooms. A room
// then grows up to MAX_STRETCH tiles to use its row, and whatever is left
// over counts as waste.
function pack(plans: Plan[], cols: number): Packed {
  const span = cols - 1 - ROOM_X0;
  const rows: { plans: Plan[]; used: number }[] = [];
  for (const plan of plans) {
    const row = rows.find((r) => r.used + 1 + plan.w <= span);
    if (row) {
      row.plans.push(plan);
      row.used += 1 + plan.w;
    } else {
      rows.push({ plans: [plan], used: plan.w });
    }
  }

  let waste = 0;
  const placedRows: Placed[][] = [];
  for (const { plans: rowPlans } of rows) {
    const height = Math.max(...rowPlans.map((p) => p.h));
    const width = rowPlans.reduce((n, p) => n + p.w, 0) + rowPlans.length - 1;
    let extra = Math.max(0, span - width);
    const grow = rowPlans.map(() => 0);
    while (extra > 0) {
      let grew = false;
      for (let i = 0; i < rowPlans.length && extra > 0; i++) {
        if (grow[i]! < MAX_STRETCH) {
          grow[i]! += 1;
          extra -= 1;
          grew = true;
        }
      }
      if (!grew) break;
    }
    // The nap room, lounge and kitchen can take any leftover: more beds,
    // a bigger rug, a longer counter. Team rooms stay close to their size.
    const sponge = rowPlans.findIndex((p) => STRETCHY.has(p.kind));
    if (sponge >= 0) {
      grow[sponge]! += extra;
      extra = 0;
    }
    waste += extra;
    let x = ROOM_X0;
    const placed: Placed[] = [];
    rowPlans.forEach((plan, i) => {
      const w = Math.min(plan.w + grow[i]!, span);
      placed.push({ plan, x, y: 0, w, h: height });
      x += w + 1;
    });
    placedRows.push(placed);
  }
  return { cols, rows: placedRows, waste };
}

function choosePacking(plans: Plan[]): Packed {
  const widest = Math.max(...plans.map((p) => p.w));
  const minCols = Math.max(40, widest + ROOM_X0 + 1);
  let best: { packed: Packed; score: number } | null = null;
  for (let cols = minCols; cols <= 112; cols += 4) {
    const packed = pack(plans, cols);
    const rowsTall =
      WALL_BACK +
      1 +
      packed.rows.reduce(
        (n, r) => n + (r[0]?.h ?? 0) + 1 + CORRIDOR_H + WALL_BACK,
        0,
      ) +
      YARD_H;
    const aspect = cols / rowsTall;
    const score =
      Math.abs(aspect - TARGET_ASPECT) + (6 * packed.waste) / (cols * rowsTall);
    if (!best || score < best.score) best = { packed, score };
  }
  return best!.packed;
}

export function buildWorld(groups: TeamGroup[]): World {
  const agents = groups.reduce(
    (n, g) => n + g.members.filter((m) => m.kind === "desk").length,
    0,
  );
  const wantBeds = Math.max(2, Math.min(6, Math.ceil(agents / 4)));
  const plans: Plan[] = [
    shared("lobby", "Lobby", 8),
    ...groups.map(teamPlan),
    shared("lounge", "Lounge", 11),
    shared("kitchen", "Kitchen", 9),
    shared("nap", "Nap room", wantBeds * 2 + 1),
    shared("bath", "Bathroom", 6),
  ];
  const packed = choosePacking(plans);
  const cols = packed.cols;

  let y = WALL_BACK;
  const corridors: number[] = [];
  for (const row of packed.rows) {
    for (const p of row) p.y = y;
    const h = row[0]?.h ?? 0;
    corridors.push(y + h + 1);
    y += h + 1 + CORRIDOR_H + WALL_BACK;
  }
  const buildingBottom = y - 1;
  const yardTop = buildingBottom + 1;
  const rows = yardTop + YARD_H + 1;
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
    smoke: [],
  };
  let spawn: Spot | null = null;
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
  const prop = (
    sprite: string,
    x: number,
    yy: number,
    w = 1,
    more: Partial<Furniture> = {},
  ) => put({ kind: "prop", sprite, x, y: yy, w, h: 1, solid: true, ...more });

  const lastCorridor = corridors[corridors.length - 1] ?? 1;
  addRoom({
    kind: "hall",
    name: "Hallway",
    subtitle: null,
    x: 1,
    y: WALL_BACK,
    w: HALL_W,
    h: lastCorridor + CORRIDOR_H - WALL_BACK,
    floor: "hall",
    accent: "#9aa7c7",
  });
  const corridorRows = new Set(
    corridors.flatMap((cy) => [cy - 1, cy, cy + 1, cy + 2]),
  );
  for (let cy = WALL_BACK + 1; cy < lastCorridor; cy += 4) {
    if (corridorRows.has(cy)) continue;
    put({
      kind: (cy - WALL_BACK) % 8 === 1 ? "plant" : "cooler",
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
      spot(`stroll:${cy}:a`, Math.floor(cols * 0.3), cy, "right", "stand"),
      spot(`stroll:${cy}:b`, Math.floor(cols * 0.65), cy + 1, "left", "stand"),
    );
  }

  const roomBottomDoor = (p: Placed, style: FloorStyle) =>
    door(p.x + Math.floor(p.w / 2) - 1, p.y + p.h, style);

  for (const row of packed.rows) {
    for (const p of row) {
      const { plan } = p;
      if (plan.kind === "team" && plan.group) {
        const g = plan.group;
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
        roomBottomDoor(p, "hall");
        for (let wx = p.x + 2; wx < p.x + p.w - 2; wx += 5) {
          put({ kind: "window", x: wx, y: p.y - 1, w: 2, h: 1, solid: false });
        }
        const fixtures = plan.loose;
        const placeFixture = (m: Member, fx: number, fy: number) => {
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
        };
        const placeDesk = (m: Member, dx: number, dy: number) => {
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
              { x: (dx + 1) * TILE + 8, y: (dy + 1) * TILE + 12 },
              "#4a3f63",
            ),
            stand: { x: dx + 1, y: dy + 1 },
          });
        };
        const fixtureCols = Math.min(plan.fc, Math.max(1, fixtures.length));
        const fixtureOffset = Math.floor(
          (p.w - (fixtureCols * FIXTURE_PITCH + 1)) / 2,
        );
        fixtures.forEach((m, i) => {
          placeFixture(
            m,
            p.x + 1 + fixtureOffset + (i % fixtureCols) * FIXTURE_PITCH,
            p.y + Math.floor(i / fixtureCols) * FIXTURE_ROW,
          );
        });
        const deskTop =
          p.y + 1 + Math.ceil(fixtures.length / fixtureCols) * FIXTURE_ROW;
        if (plan.bayRows) {
          const rowW = Math.max(...plan.bayRows.map(bayRowWidth));
          const offset = Math.floor((p.w - (rowW + 3)) / 2);
          plan.bayRows.forEach((row, ri) => {
            let bx = p.x + 1 + offset;
            const dy = deskTop + ri * 3;
            for (const bay of row) {
              placeDesk(bay.desk, bx, dy);
              bay.fixtures.forEach((m, i) =>
                placeFixture(m, bx + 2 + i * 2, dy),
              );
              bx += bay.w + BAY_GAP;
            }
          });
        } else {
          const offset = Math.floor((p.w - (plan.c * PITCH + 1)) / 2);
          plan.desks.forEach((m, i) => {
            placeDesk(
              m,
              p.x + 1 + offset + (i % plan.c) * PITCH,
              deskTop + Math.floor(i / plan.c) * 3,
            );
          });
        }
        put({ kind: "plant", x: p.x, y: p.y, w: 1, h: 1, solid: true });
        put({
          kind: "plant",
          x: p.x + p.w - 1,
          y: p.y,
          w: 1,
          h: 1,
          solid: true,
        });
        // A lamp and a bookshelf in the corners by the door wall, where
        // nobody sits or walks through.
        const bottomRow = p.y + p.h - 1;
        const free = (cx: number) =>
          !furniture.some(
            (f) => f.solid && f.y === bottomRow && cx >= f.x && cx < f.x + f.w,
          );
        if (p.h >= 5 && free(p.x)) prop("floor-lamp", p.x, bottomRow);
        if (p.h >= 5 && free(p.x + p.w - 1)) {
          prop("plant-tall", p.x + p.w - 1, bottomRow, 1, { variant: "teal" });
        }
        continue;
      }

      const room: Room = {
        kind: plan.kind,
        name: plan.name,
        subtitle: null,
        x: p.x,
        y: p.y,
        w: p.w,
        h: p.h,
        floor: plan.kind as FloorStyle,
        accent:
          plan.kind === "lobby"
            ? "#e2b15a"
            : plan.kind === "kitchen"
              ? "#5ec2e0"
              : plan.kind === "lounge"
                ? "#e07a5f"
                : plan.kind === "bath"
                  ? "#7fd1c7"
                  : "#b59cff",
      };
      addRoom(room);
      const bottom = room.y + room.h - 1;
      const midX = room.x + Math.floor(room.w / 2);
      const place = (
        kind: FurnitureKind,
        x: number,
        yy: number,
        w = 1,
        h = 1,
        solid = true,
      ) => put({ kind, x, y: yy, w, h, solid });

      if (plan.kind === "lobby") {
        roomBottomDoor(p, "lobby");
        place("reception", room.x + 2, room.y + 1, 3);
        place("plant", room.x, room.y);
        place("plant", room.x + room.w - 1, room.y);
        place("cooler", room.x + room.w - 1, room.y + 2);
        place("mat", midX - 1, bottom, 2, 1, false);
        if (room.h >= 6) {
          prop("lobby-couch", room.x, bottom - 2, 3, { variant: "sage" });
          prop("lobby-coat-rack", room.x + room.w - 1, bottom - 1);
          prop("floor-lamp", room.x, bottom);
        }
        place("window", room.x + 2, room.y - 1, 2, 1, false);
        spawn = spot("spawn", midX, bottom - 1, "up", "stand");
      } else if (plan.kind === "kitchen") {
        door(room.x + room.w - 3, room.y + room.h, "hall");
        place("counter", room.x, room.y, room.w - 3);
        place("coffee", room.x + 1, room.y);
        place("fridge", room.x + room.w - 1, room.y);
        place("table", room.x + 3, room.y + 2, 2, 2);
        place("stool", room.x + 2, room.y + 2, 1, 1, false);
        place("stool", room.x + 5, room.y + 3, 1, 1, false);
        place("plant", room.x, bottom);
        prop("kitchen-kettle", room.x + 2, room.y, 1, { solid: false });
        prop("kitchen-pendant", room.x + 3, room.y + 2, 1, { solid: false });
        prop("kitchen-pendant", room.x + 4, room.y + 2, 1, {
          solid: false,
          variant: "teal",
        });
        prop("kitchen-cooler", room.x + room.w - 1, bottom, 1, {
          anim: "bubble",
        });
        for (let i = 0; i < 3; i++) {
          spots.coffee.push(
            spot(`coffee:${i}`, room.x + i, room.y + 1, "up", "stand"),
          );
        }
        spots.coffee.push(
          spot("coffee:stool:a", room.x + 2, room.y + 2, "right", "stand"),
          spot("coffee:stool:b", room.x + 5, room.y + 3, "left", "stand"),
        );
      } else if (plan.kind === "lounge") {
        door(room.x + room.w - 3, room.y + room.h, "hall");
        place("tv", room.x + 4, room.y, 3);
        place("bookshelf", room.x + 1, room.y, 2);
        place("plant", room.x + room.w - 1, room.y);
        place("rug", room.x + 2, room.y + 2, 7, room.h - 3, false);
        prop("break-arcade", room.x, room.y, 1, { anim: "idle" });
        if (room.w >= 11) prop("break-vending", room.x + room.w - 3, room.y, 2);
        if (room.w >= 17) {
          prop("lobby-aquarium", room.x + 8, room.y, 4, { anim: "swim" });
        }
        prop("break-beanbag", room.x + room.w - 1, room.y + 2, 1, {
          variant: "teal",
        });
        prop("break-beanbag", room.x + room.w - 1, room.y + 3, 1, {
          variant: "rust",
        });
        prop("floor-lamp", room.x, bottom);
        for (const cx of [room.x + 2, room.x + 6]) {
          place("couch", cx, bottom - 1, 3, 1, false);
          for (let i = 0; i < 3; i++) {
            spots.lounge.push(
              spot(
                `lounge:${cx + i}`,
                cx + i,
                bottom - 1,
                "up",
                "sit",
                undefined,
                COUCH_BACK,
              ),
            );
          }
        }
      } else if (plan.kind === "bath") {
        roomBottomDoor(p, "hall");
        for (let i = 0; i < 3; i++) {
          place("stall", room.x + i * 2, room.y);
          spots.bath.push(
            spot(`bath:${i}`, room.x + i * 2, room.y + 1, "up", "stand"),
          );
        }
        place("sink", room.x + room.w - 1, room.y + 3);
        place("sink", room.x + room.w - 1, room.y + 4);
        prop("plant-fern", room.x, room.y + room.h - 1, 1, { variant: "teal" });
        spots.bath.push(
          spot("bath:sink", room.x + room.w - 2, room.y + 3, "right", "stand"),
        );
      } else if (plan.kind === "nap") {
        roomBottomDoor(p, "hall");
        const beds = Math.min(MAX_BEDS, Math.floor((room.w - 1) / 2));
        for (let i = 0; i < beds; i++) {
          const bx = room.x + 1 + i * 2;
          place("bed", bx, room.y, 1, 2, false);
          if (i < beds - 1) place("nightstand", bx + 1, room.y);
          spots.beds.push(
            spot(`bed:${i}`, bx, room.y + 1, "down", "sleep", {
              x: bx * TILE + 8,
              y: room.y * TILE + 22,
            }),
          );
        }
        place("rug", room.x + 1, room.y + 3, room.w - 2, room.h - 4, false);
        prop("floor-lamp", room.x, bottom);
        prop("plant-fern", room.x + room.w - 1, bottom);
      }
    }
  }

  // Backyard, through a door in the bottom wall from the last corridor.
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
  for (let i = 0; i < WALL_BACK; i++) {
    door(Math.floor(cols / 2) - 1, buildingBottom - i, "hall");
  }
  put({ kind: "tree", x: 2, y: yardTop + 1, w: 2, h: 2, solid: true });
  put({ kind: "bench", x: 6, y: yardTop + 3, w: 2, h: 1, solid: false });
  spots.bench.push(
    spot("bench:0", 6, yardTop + 3, "down", "sit", {
      x: 6 * TILE + 8,
      y: (yardTop + 3) * TILE + 11,
    }),
    spot("bench:1", 7, yardTop + 3, "down", "sit", {
      x: 7 * TILE + 8,
      y: (yardTop + 3) * TILE + 11,
    }),
  );
  const courtW = 15;
  const court = {
    x: cols - 2 - courtW,
    y: yardTop + 1,
    w: courtW,
    h: YARD_H - 2,
  };
  // The dumpster, back-left by the fence, with room to stand around it.
  const dumpster = { x: 2, y: yardTop + 6 };
  put({
    kind: "dumpster",
    x: dumpster.x,
    y: dumpster.y,
    w: 3,
    h: 2,
    solid: true,
  });
  put({
    kind: "butts",
    x: dumpster.x + 3,
    y: dumpster.y + 1,
    w: 2,
    h: 1,
    solid: false,
  });
  // The circle they talk in: two rows facing each other beside the dumpster,
  // far enough apart to see who is who, then the gaps between for a crowd.
  const circle = { left: dumpster.x + 4, top: yardTop + 5 };
  const smokeSpots: { x: number; y: number; dir: Dir }[] = [];
  for (const shift of [0, 1, 2]) {
    for (let i = 0; i < 4; i++) {
      for (const row of [0, 3]) {
        const x = circle.left + i * 3 + shift;
        const y = circle.top + row;
        if (x >= court.x - 1) continue;
        smokeSpots.push({ x, y, dir: i < 2 ? "right" : "left" });
      }
    }
  }
  smokeSpots.forEach((t, i) =>
    spots.smoke.push(spot(`smoke:${i}`, t.x, t.y, t.dir, "smoke")),
  );
  const flowerAt: [number, number][] = [
    [12, 1],
    [14, 6],
    [17, 2],
    [court.x - 4, 4],
  ];
  for (const [fx, fy] of flowerAt) {
    if (fx > 10 && fx < court.x - 1) {
      put({
        kind: "flowers",
        x: fx,
        y: yardTop + fy,
        w: 1,
        h: 1,
        solid: false,
      });
    }
  }
  if (court.x > 24) {
    put({
      kind: "tree",
      x: court.x - 6,
      y: yardTop + 5,
      w: 2,
      h: 2,
      solid: true,
    });
  }
  // A pond with ducks between the bench and the court, where there is room.
  if (court.x >= 34) {
    put({ kind: "pond", x: 19, y: yardTop + 4, w: 6, h: 3, solid: true });
    prop("park-reeds", 18, yardTop + 5, 1, { anim: "sway", solid: false });
    prop("park-rock", 25, yardTop + 6, 1);
    prop("park-picnic-table", 27, yardTop + 5, 2);
  }
  prop("street-lamp", 9, yardTop + 3);
  prop("street-lamp", court.x - 2, yardTop + 3);
  prop("park-bush-large", 13, yardTop + 7, 2);
  if (court.x > 30) {
    prop("park-pine", court.x - 4, yardTop + 1, 2);
    prop("park-bush", court.x - 9, yardTop + 7, 1, { variant: "flower" });
  }
  for (let cy = court.y; cy < court.y + court.h; cy++) {
    for (let cx = court.x; cx < court.x + court.w; cx++) {
      floor[at(cx, cy)] = "court";
    }
  }
  const netX = court.x + Math.floor(courtW / 2);
  put({
    kind: "net",
    x: netX,
    y: court.y + 1,
    w: 1,
    h: court.h - 2,
    solid: true,
  });
  const midY = court.y + Math.floor(court.h / 2);
  spots.court.push(spot("court:left", court.x + 3, midY, "right", "tennis"));
  spots.court.push(
    spot("court:right", court.x + courtW - 4, midY, "left", "tennis"),
  );
  spots.stroll.push(
    spot("stroll:yard:a", 13, yardTop + 3, "down", "stand"),
    spot("stroll:yard:b", 17, yardTop + 7, "left", "stand"),
  );

  // Planters and benches along the corridors' north wall, clear of every
  // door and of the spots where bots stretch their legs.
  const strolls = new Set(spots.stroll.map((sp) => at(sp.tile.x, sp.tile.y)));
  for (const cy of corridors) {
    let n = 0;
    for (let cx = ROOM_X0 + 3; cx < cols - 4; cx += 7) {
      const clear = [cx - 1, cx, cx + 1, cx + 2].every(
        (x) =>
          cell[at(x, cy - 1)] === CELL_WALL &&
          cell[at(x, cy + CORRIDOR_H)] === CELL_WALL &&
          !strolls.has(at(x, cy)) &&
          !strolls.has(at(x, cy + 1)),
      );
      if (!clear) continue;
      if (n % 3 === 1) prop("owner-bench", cx, cy, 2);
      else if (n % 3 === 0) prop("street-planter", cx, cy);
      else prop("plant-tall", cx, cy);
      n += 1;
    }
  }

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
    spawn: spawn ?? spot("spawn", ROOM_X0 + 2, 2, "up", "stand"),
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
