import {
  hashString,
  msOf,
  NAP_AFTER_MIN,
  type BotStatus,
  type OfficeBot,
  type Place,
} from "./office-model";
import {
  findPath,
  TILE,
  tileCenter,
  tileOf,
  walkableAt,
  type Dir,
  type Pt,
  type Spot,
  type World,
} from "./world-layout";

// Who is where on the map, and how they get there. Bots that are working,
// waiting or blocked sit at their desk; idle bots nap after 70 minutes, the
// two longest-idle awake ones play tennis, and the rest wander between the
// kitchen, lounge, bathroom, bench and their desk. In free time everyone who
// isn't working is at the dumpster, and for a smoke break they all are.
// Moves follow
// breadth-first paths along the tiles. The player is "You", steered by
// keys, clicks or taps.

export const PLAYER_ID = "__you__";
export const ROOMBA_ID = "__roomba__";
const ROOMBA_SPEED = 22;
const BOT_SPEED = 46;
// Everyone hurries out when free time starts.
const FREE_TIME_SPEED = 110;
const PLAYER_SPEED = 80;
const TALK_RANGE = 28;
const HIT_RADIUS = 14;
export const EFFECT_MS = 4_000;

export type EffectKind = "done" | "ping" | "alert";
export type Effect = { kind: EffectKind; at: number };

// What a status change looks like on the map: finishing work is a check
// mark and confetti, a new ask is a ping, a new error is a shake.
export function transitionEffect(
  prev: BotStatus | undefined,
  next: BotStatus,
): EffectKind | null {
  if (prev === undefined || prev === next) return null;
  if (next === "waiting") return "ping";
  if (next === "blocked") return "alert";
  if (prev === "working" && next === "idle") return "done";
  return null;
}

type Mode =
  | "work"
  | "nap"
  | "tennis"
  | "wander"
  | "away"
  | "player"
  | "roomba"
  | "smoke";
type Activity =
  | "desk"
  | "kitchen"
  | "lounge"
  | "bath"
  | "bench"
  | "stroll"
  | "smoke";
const PLAN: [Activity, number][] = [
  ["desk", 3],
  ["kitchen", 3],
  ["lounge", 2],
  ["bench", 2],
  ["smoke", 2],
  ["bath", 1],
  ["stroll", 1],
];
const STEP: Record<Dir, Pt> = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

export type Actor = {
  id: string;
  x: number;
  y: number;
  path: Pt[];
  dir: Dir;
  stride: number;
  spot: Spot | null;
  goal: Place;
  place: Place;
  hidden: boolean;
  mode: Mode;
  until: number;
  cycle: number;
  faceTo: Pt | null;
};

function noise(seed: number): number {
  const x = Math.sin(seed) * 10000;
  return x - Math.floor(x);
}

export class WorldSim {
  readonly actors = new Map<string, Actor>();
  held: Dir | null = null;
  motion = true;
  // Free time: everyone who isn't working is out at the dumpster.
  freeTime = false;
  // A smoke break is being talked through, live or replayed: everyone is out
  // for it, whatever they were doing.
  gathered = false;
  onPlaces: (() => void) | null = null;
  // Status changes seen in the last few seconds, by bot id.
  readonly effects = new Map<string, Effect>();
  private readonly statuses = new Map<string, BotStatus>();
  // Where bots stood on the previous map, for a rebuilt one to pick up.
  private carry = new Map<string, { x: number; y: number; dir: Dir }>();
  private readonly world: World;
  private readonly taken = new Map<string, string>();
  private synced = false;
  private dirty = false;

  constructor(world: World) {
    this.world = world;
    const start = world.spawn.px;
    this.actors.set(PLAYER_ID, {
      id: PLAYER_ID,
      x: start.x,
      y: start.y,
      path: [],
      dir: "up",
      stride: 0,
      spot: null,
      goal: "stroll",
      place: "stroll",
      hidden: false,
      mode: "player",
      until: 0,
      cycle: 0,
      faceTo: null,
    });
    const hall = world.rooms.find((r) => r.kind === "hall");
    const home = hall
      ? tileCenter({ x: hall.x, y: hall.y + hall.h - 1 })
      : start;
    this.actors.set(ROOMBA_ID, {
      id: ROOMBA_ID,
      x: home.x,
      y: home.y,
      path: [],
      dir: "up",
      stride: 0,
      spot: null,
      goal: "stroll",
      place: "stroll",
      hidden: false,
      mode: "roomba",
      until: 0,
      cycle: 0,
      faceTo: null,
    });
  }

  get player(): Actor {
    return this.actors.get(PLAYER_ID)!;
  }

  // A rebuilt map (a bot came or went) keeps everyone where they stood on
  // the old one, as long as that tile is still floor here.
  adopt(prev: WorldSim) {
    const fits = (at: { x: number; y: number }) => {
      const t = tileOf(at);
      return walkableAt(this.world, t.x, t.y);
    };
    const before = prev.player;
    if (fits(before)) {
      const p = this.player;
      p.x = before.x;
      p.y = before.y;
      p.dir = before.dir;
    }
    this.carry = new Map(prev.carry);
    for (const a of prev.actors.values()) {
      if (a.id === PLAYER_ID || a.id === ROOMBA_ID || a.hidden) continue;
      if (fits(a)) this.carry.set(a.id, { x: a.x, y: a.y, dir: a.dir });
    }
    for (const [id, status] of prev.statuses) this.statuses.set(id, status);
    for (const [id, effect] of prev.effects) this.effects.set(id, effect);
    this.motion = prev.motion;
    this.freeTime = prev.freeTime;
    this.gathered = prev.gathered;
    this.synced = prev.synced;
  }

  // Anything in motion or mid-effect: the frame loop idles when not.
  busy(now: number): boolean {
    if (this.held) return true;
    for (const effect of this.effects.values()) {
      if (now - effect.at < EFFECT_MS) return true;
    }
    for (const a of this.actors.values()) {
      if (!a.hidden && a.path.length) return true;
    }
    return false;
  }

  sync(bots: OfficeBot[], now: number) {
    const move = this.motion && this.synced;
    this.synced = true;
    const ids = new Set(bots.map((b) => b.id));
    for (const id of [...this.actors.keys()]) {
      if (id !== PLAYER_ID && id !== ROOMBA_ID && !ids.has(id)) {
        this.release(id);
        this.actors.delete(id);
      }
    }

    for (const id of [...this.statuses.keys()]) {
      if (!ids.has(id)) this.statuses.delete(id);
    }
    for (const [id, effect] of this.effects) {
      if (!ids.has(id) || now - effect.at >= EFFECT_MS) this.effects.delete(id);
    }
    for (const bot of bots) {
      const kind = transitionEffect(this.statuses.get(bot.id), bot.status);
      if (kind) this.effects.set(bot.id, { kind, at: now });
      this.statuses.set(bot.id, bot.status);
    }

    const seatOf = (id: string) => this.world.stations.get(id)?.seat ?? null;
    const idle = bots
      .filter((b) => b.status === "idle" && seatOf(b.id))
      .map((b) => {
        const ms = msOf(b.lastActiveAt);
        return { b, mins: ms === null ? 0 : Math.max(0, (now - ms) / 60000) };
      });
    const napping = new Set(
      idle.filter((x) => x.mins >= NAP_AFTER_MIN).map((x) => x.b.id),
    );
    const awake = idle
      .filter((x) => x.mins < NAP_AFTER_MIN)
      .sort((a, b) => b.mins - a.mins || a.b.name.localeCompare(b.b.name));
    const tennis = new Set(
      awake.length >= 2 ? [awake[0]!.b.id, awake[1]!.b.id] : [],
    );

    for (const bot of bots) {
      const seat = seatOf(bot.id);
      if (!seat) continue;
      let a = this.actors.get(bot.id);
      if (!a) {
        const start = seat.px;
        a = {
          id: bot.id,
          x: start.x,
          y: start.y,
          path: [],
          dir: "up",
          stride: 0,
          spot: null,
          goal: "desk",
          place: "desk",
          hidden: true,
          mode: "away",
          until: 0,
          cycle: hashString(bot.id) % 97,
          faceTo: null,
        };
        const kept = this.carry.get(bot.id);
        if (kept) {
          a.x = kept.x;
          a.y = kept.y;
          a.dir = kept.dir;
          a.hidden = false;
        }
        this.actors.set(bot.id, a);
      }
      if (bot.status === "offline" || bot.status === "unknown") {
        this.leave(a);
      } else if (this.gathered || (this.freeTime && bot.status !== "working")) {
        a.mode = "smoke";
        const here =
          a.spot?.key.startsWith("smoke:") === true
            ? a.spot
            : this.free(this.world.spots.smoke, a.id, 0);
        const overflow = here
          ? null
          : this.free(this.world.spots.stroll, a.id, 0);
        if (here) this.go(a, here, "smoke", move);
        else if (overflow) this.go(a, overflow, "stroll", move);
        else this.go(a, seat, "desk", move);
      } else if (bot.status !== "idle") {
        a.mode = "work";
        this.go(a, seat, "desk", move);
      } else if (napping.has(bot.id)) {
        a.mode = "nap";
        const bed =
          a.spot?.key.startsWith("bed:") === true
            ? a.spot
            : this.free(this.world.spots.beds, a.id, 0);
        const couch = bed ? null : this.free(this.world.spots.lounge, a.id, 0);
        if (bed) this.go(a, bed, "nap", move);
        else if (couch) this.go(a, couch, "lounge", move);
        else this.go(a, seat, "desk", move);
      } else if (tennis.has(bot.id)) {
        a.mode = "tennis";
        const side =
          a.spot?.key.startsWith("court:") === true
            ? a.spot
            : this.free(this.world.spots.court, a.id, 0);
        if (side) this.go(a, side, "court", move);
      } else if (a.mode !== "wander" || now >= a.until) {
        a.mode = "wander";
        this.wander(a, now, move);
      }
    }
    this.carry.clear();
  }

  step(dtMs: number, now: number) {
    for (const a of this.actors.values()) {
      if (a.hidden) continue;
      if (a.mode === "player" && !a.path.length && this.held)
        this.stepPlayer(a);
      if (a.mode === "roomba" && !a.path.length && now >= a.until) {
        this.patrol(a, now);
      }
      if (a.path.length) {
        const speed =
          a.mode === "player"
            ? PLAYER_SPEED
            : a.mode === "roomba"
              ? ROOMBA_SPEED
              : a.mode === "smoke"
                ? FREE_TIME_SPEED
                : BOT_SPEED;
        this.advance(a, (dtMs * speed) / 1000);
        if (a.mode === "player" && !a.path.length && this.held)
          this.stepPlayer(a);
      } else if (a.mode === "wander" && now >= a.until) {
        this.wander(a, now, this.motion);
      }
    }
    if (this.dirty) {
      this.dirty = false;
      this.onPlaces?.();
    }
  }

  // A key press moves at least one tile, even if released before the next frame.
  press(dir: Dir) {
    this.held = dir;
    const p = this.player;
    if (!p.path.length) this.stepPlayer(p);
  }

  walkPlayerTo(tile: Pt) {
    const p = this.player;
    const target = { x: tile.x, y: tile.y };
    const near = (t: Pt) =>
      walkableAt(this.world, t.x, t.y) &&
      Math.abs(t.x - target.x) + Math.abs(t.y - target.y) <= 1;
    const path = findPath(this.world, tileOf(p), target, (t) =>
      walkableAt(this.world, target.x, target.y)
        ? t.x === target.x && t.y === target.y
        : near(t),
    );
    if (!path) return;
    p.faceTo = null;
    p.path = path.map(tileCenter);
  }

  approach(botId: string) {
    const bot = this.actors.get(botId);
    const station = this.world.stations.get(botId);
    const present = !!bot && !bot.hidden;
    const p = this.player;
    if (present) {
      const target = tileOf(bot);
      const path = findPath(this.world, tileOf(p), target, (t) => {
        const d = Math.abs(t.x - target.x) + Math.abs(t.y - target.y);
        return d === 1 && walkableAt(this.world, t.x, t.y);
      });
      if (!path) return;
      p.faceTo = { x: bot.x, y: bot.y };
      p.path = path.map(tileCenter);
    } else if (station) {
      const path = findPath(this.world, tileOf(p), station.stand);
      if (!path) return;
      p.faceTo = {
        x: (station.x + station.w / 2) * TILE,
        y: station.y * TILE + 8,
      };
      p.path = path.map(tileCenter);
    } else {
      return;
    }
    // Reduced motion: no walk, the player is simply there.
    const end = p.path[p.path.length - 1];
    if (!this.motion && end) {
      p.x = end.x;
      p.y = end.y;
      p.path = [];
    }
    if (!p.path.length) this.face(p, p.faceTo);
  }

  // Bots close enough to "hear" from the player, nearest first.
  nearby(range: number, limit: number): string[] {
    const p = this.player;
    const found: { id: string; d: number }[] = [];
    for (const a of this.actors.values()) {
      if (a.id === PLAYER_ID || a.id === ROOMBA_ID || a.hidden) continue;
      const d = Math.hypot(a.x - p.x, a.y - 4 - p.y);
      if (d < range) found.push({ id: a.id, d });
    }
    return found
      .sort((a, b) => a.d - b.d)
      .slice(0, limit)
      .map((x) => x.id);
  }

  nearestBot(): string | null {
    const p = this.player;
    let best: string | null = null;
    let bestDist = TALK_RANGE;
    for (const a of this.actors.values()) {
      if (a.id === PLAYER_ID || a.id === ROOMBA_ID || a.hidden) continue;
      const d = Math.hypot(a.x - p.x, a.y - 4 - p.y);
      if (d < bestDist) {
        best = a.id;
        bestDist = d;
      }
    }
    return best;
  }

  // The bot under a click: the nearest avatar within reach of the point
  // (generous, since avatars are small when the whole office is in view),
  // else the desk, cabinet or rack the point lands on.
  hitTest(x: number, y: number): string | null {
    let best: string | null = null;
    let bestDist = HIT_RADIUS;
    for (const a of this.actors.values()) {
      if (a.hidden || a.id === PLAYER_ID || a.id === ROOMBA_ID) continue;
      const cy = a.place === "nap" ? a.y - 12 : a.y - 11;
      const d = Math.hypot(a.x - x, cy - y);
      if (d < bestDist) {
        best = a.id;
        bestDist = d;
      }
    }
    if (best) return best;
    for (const st of this.world.stations.values()) {
      const top = st.y * TILE - 14;
      const bottom = st.kind === "desk" ? (st.y + 2) * TILE : (st.y + 1) * TILE;
      if (
        x >= st.x * TILE - 2 &&
        x < (st.x + st.w) * TILE + 2 &&
        y >= top &&
        y < bottom
      ) {
        return st.botId;
      }
    }
    return null;
  }

  places(): Map<string, Place> {
    const out = new Map<string, Place>();
    for (const st of this.world.stations.values()) {
      if (st.kind !== "desk") out.set(st.botId, st.kind);
    }
    for (const a of this.actors.values()) {
      if (a.id !== PLAYER_ID && a.id !== ROOMBA_ID) {
        out.set(a.id, a.hidden ? "away" : a.place);
      }
    }
    return out;
  }

  // The roomba picks a random hallway tile and trundles there.
  private patrol(a: Actor, now: number) {
    a.cycle += 1;
    const halls = this.world.rooms.filter((r) => r.kind === "hall");
    const hall = halls[Math.floor(noise(a.cycle * 31) * halls.length)];
    if (!hall) return;
    const target = {
      x: hall.x + Math.floor(noise(a.cycle * 17 + 1) * hall.w),
      y: hall.y + Math.floor(noise(a.cycle * 13 + 2) * hall.h),
    };
    a.until = now + 1500 + noise(a.cycle * 7 + 3) * 4000;
    if (!walkableAt(this.world, target.x, target.y)) return;
    const path = findPath(this.world, tileOf(a), target);
    if (path) a.path = path.map(tileCenter);
  }

  private wander(a: Actor, now: number, move: boolean) {
    a.cycle += 1;
    const seed = hashString(a.id) + a.cycle * 7919;
    const total = PLAN.reduce((n, [, w]) => n + w, 0);
    let roll = noise(seed) * total;
    let activity: Activity = "desk";
    for (const [name, weight] of PLAN) {
      if (roll < weight) {
        activity = name;
        break;
      }
      roll -= weight;
    }
    a.until = now + 20_000 + noise(seed + 1) * 30_000;
    const seat = this.world.stations.get(a.id)?.seat;
    if (!seat) return;
    const spots = this.world.spots;
    const list =
      activity === "kitchen"
        ? spots.coffee
        : activity === "lounge"
          ? spots.lounge
          : activity === "bath"
            ? spots.bath
            : activity === "bench"
              ? spots.bench
              : activity === "stroll"
                ? spots.stroll
                : activity === "smoke"
                  ? spots.smoke
                  : null;
    const spot = list ? this.free(list, a.id, noise(seed + 2)) : null;
    if (spot) this.go(a, spot, activity, move);
    else this.go(a, seat, "desk", move);
  }

  private free(list: Spot[], id: string, r: number): Spot | null {
    const open = list.filter((s) => {
      const owner = this.taken.get(s.key);
      return !owner || owner === id;
    });
    return open[Math.floor(r * open.length)] ?? null;
  }

  private go(a: Actor, spot: Spot, place: Place, move: boolean) {
    a.goal = place;
    if (!a.hidden && a.spot?.key === spot.key) {
      if (!a.path.length) this.setPlace(a, place);
      return;
    }
    this.release(a.id);
    this.taken.set(spot.key, a.id);
    a.spot = spot;
    if (a.hidden) {
      a.hidden = false;
      const from = move ? this.world.spawn.px : spot.px;
      a.x = from.x;
      a.y = from.y;
    }
    const path = move ? findPath(this.world, tileOf(a), spot.tile) : null;
    if (!path) {
      a.x = spot.px.x;
      a.y = spot.px.y;
      a.path = [];
      this.arrive(a);
      return;
    }
    a.path = [...path.slice(0, -1).map(tileCenter), spot.px];
    this.setPlace(a, "walk");
  }

  private leave(a: Actor) {
    if (a.hidden) return;
    this.release(a.id);
    a.spot = null;
    a.path = [];
    a.hidden = true;
    a.mode = "away";
    this.setPlace(a, "away");
  }

  private release(id: string) {
    for (const [key, owner] of this.taken) {
      if (owner === id) this.taken.delete(key);
    }
  }

  private arrive(a: Actor) {
    if (a.spot) a.dir = a.spot.face;
    this.setPlace(a, a.goal);
  }

  private setPlace(a: Actor, place: Place) {
    if (a.place === place) return;
    a.place = place;
    this.dirty = true;
  }

  private face(a: Actor, to: Pt) {
    const dx = to.x - a.x;
    const dy = to.y - a.y;
    a.dir =
      Math.abs(dx) > Math.abs(dy)
        ? dx > 0
          ? "right"
          : "left"
        : dy > 0
          ? "down"
          : "up";
  }

  private stepPlayer(a: Actor) {
    const dir = this.held;
    if (!dir) return;
    a.dir = dir;
    a.faceTo = null;
    const t = tileOf(a);
    const next = { x: t.x + STEP[dir].x, y: t.y + STEP[dir].y };
    if (walkableAt(this.world, next.x, next.y)) a.path = [tileCenter(next)];
  }

  private advance(a: Actor, distance: number) {
    let left = distance;
    while (left > 0 && a.path.length) {
      const target = a.path[0]!;
      const dx = target.x - a.x;
      const dy = target.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len > 0.01) this.face(a, target);
      if (len <= left) {
        a.x = target.x;
        a.y = target.y;
        a.path.shift();
        left -= len;
        a.stride += len;
      } else {
        a.x += (dx / len) * left;
        a.y += (dy / len) * left;
        a.stride += left;
        left = 0;
      }
    }
    if (a.path.length) return;
    if (a.mode === "player") {
      if (a.faceTo) this.face(a, a.faceTo);
    } else {
      this.arrive(a);
    }
  }
}
