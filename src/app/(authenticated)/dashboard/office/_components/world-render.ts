import { STATUS_LED, type OfficeBot } from "./office-model";
import { characterLimb, characterOf, drawCharacter } from "./agent-sprites";
import { drawSprite } from "./atlas";
import { headOf } from "./avatar-heads";
import { avatarHeadroom, avatarLimb, drawAvatar } from "./avatar-sprites";
import { drawRoomba, type Pose } from "./sprites";
import { drawCabinet, drawRack } from "./fixtures";
import {
  couchLook,
  deskLook,
  drawDesk,
  drawDeskChair,
  furnitureSprite,
  hidesWalkers,
  isAnimated,
} from "./furniture-sprites";
import type { Phase } from "./world-light";
import {
  drawStaff,
  PLAYER_LOOK,
  STAFF_HEIGHT,
  staffLook,
} from "./staff-sprites";
import {
  drawSigns,
  labelPx,
  penFor,
  type Pen,
  type RoomCounts,
} from "./world-tiles";
import type { Dir, Furniture, World } from "./world-layout";
import {
  EFFECT_MS,
  PLAYER_ID,
  ROOMBA_ID,
  type Actor,
  type Effect,
  type WorldSim,
} from "./world-sim";

// One frame of the office: the cached static layer, desk screens, then
// every avatar sorted by depth, then speech bubbles and name tags on top.
// With `motion` off nothing animates, but everything is still shown.

export type FrameInput = {
  world: World;
  sim: WorldSim;
  staticLayer: HTMLCanvasElement;
  s: number;
  dpr: number;
  t: number;
  // Wall-clock ms, the clock the sim stamps status effects with.
  now: number;
  motion: boolean;
  phase: Phase;
  // The dark laid over the frame outside daytime, or null by day.
  shade: HTMLCanvasElement | null;
  // A touch device: the prompt over the nearest bot says Tap, not Enter.
  touch: boolean;
  // Bots with an ask the viewer hasn't seen yet: they pulse.
  fresh: Set<string>;
  bots: Map<string, OfficeBot>;
  selectedId: string | null;
  hoverId: string | null;
  nearId: string | null;
  dim: (bot: OfficeBot) => boolean;
  font: string;
  // Bots close enough to the player to speak, nearest first.
  speaking: string[];
  // Last night's conversation playing back, and the line it has reached.
  replay: { lines: ReplayLine[]; index: number } | null;
  // Bots the viewer seated in a space: a small plaque hangs by the tag.
  plaques: Set<string>;
};

export type ReplayLine = { speakerId: string; speaker: string; text: string };
const GREET_RANGE = 46;
const INK = "#1d1626";
const CONFETTI = ["#ffd166", "#5ee0a0", "#8ebfff", "#ff8f6b", "#d9a3ff"];

// Smoke break participant ids map onto office bots: an agent speaks under
// its own bot id, and Claude is the "app:model:claude" guest.
function actorForSpeaker(sim: WorldSim, speakerId: string): Actor | undefined {
  return (
    sim.actors.get(speakerId) ??
    sim.actors.get(speakerId.replace(/^model:/, "app:model:"))
  );
}

// The seat a sitter facing away is on: its back is drawn again over them,
// the way a chair hides the lower half of whoever sits in it.
type Cover = { sprite: string; variant?: string; x: number; y: number };
const coverCache = new WeakMap<World, Map<string, Cover>>();

function seatCovers(world: World): Map<string, Cover> {
  const hit = coverCache.get(world);
  if (hit) return hit;
  const covers = new Map<string, Cover>();
  for (const st of world.stations.values()) {
    if (!st.seat) continue;
    covers.set(st.seat.key, {
      sprite: "chair",
      variant: deskLook(st.x, st.y).chair,
      x: (st.x + 1) * 16,
      y: (st.y + 1) * 16,
    });
  }
  for (const f of world.furniture) {
    if (f.kind !== "couch") continue;
    for (let i = 0; i < f.w; i++) {
      covers.set(`lounge:${f.x + i}`, {
        sprite: "break-couch-back",
        variant: couchLook(f.x, f.y),
        x: f.x * 16,
        y: f.y * 16,
      });
    }
  }
  coverCache.set(world, covers);
  return covers;
}

// Fixtures stand in rows, closer together than their names are long. Each
// name gets the width up to its neighbour's far side, and every second one
// in a row drops a line, so the names read in full instead of as initials.
type FixtureTag = { drop: boolean; maxW: number };
const fixtureTagCache = new WeakMap<World, Map<string, FixtureTag>>();

function fixtureTags(world: World): Map<string, FixtureTag> {
  const hit = fixtureTagCache.get(world);
  if (hit) return hit;
  const out = new Map<string, FixtureTag>();
  const rows = new Map<number, { id: string; x: number }[]>();
  for (const st of world.stations.values()) {
    if (st.kind === "desk") continue;
    const row = rows.get(st.y) ?? [];
    row.push({ id: st.botId, x: st.x });
    rows.set(st.y, row);
  }
  for (const row of rows.values()) {
    row.sort((a, b) => a.x - b.x);
    row.forEach((item, i) => {
      const gaps = [row[i - 1], row[i + 1]].flatMap((n) =>
        n ? [Math.abs(n.x - item.x)] : [],
      );
      const gap = gaps.length ? Math.min(...gaps) : 8;
      out.set(item.id, {
        drop: i % 2 === 1,
        maxW: Math.min(8, gap * 2) * 16 - 8,
      });
    });
  }
  fixtureTagCache.set(world, out);
  return out;
}

type Scene = { moving: Furniture[]; solid: Furniture[] };
const sceneCache = new WeakMap<World, Scene>();

// The furniture that animates, and the furniture someone can stand behind.
function sceneOf(world: World): Scene {
  const hit = sceneCache.get(world);
  if (hit) return hit;
  const scene = {
    moving: world.furniture.filter(isAnimated),
    solid: world.furniture.filter(hidesWalkers),
  };
  sceneCache.set(world, scene);
  return scene;
}

// How far above its feet an actor's head ends: an owl is short, a person
// tall, a picture's head taller still, and a seat at a desk lifts them all.
function headRoom(a: Actor, look: OfficeBot["look"]): number {
  // At a desk the mark has to clear the monitor in front of the sitter.
  if (a.place === "desk") return 46;
  if (characterOf(look)) return 20;
  const head = headOf(look);
  return head ? avatarHeadroom(head) : STAFF_HEIGHT + 1;
}

function poseOf(a: Actor): Pose {
  if (a.path.length) return "walk";
  if (a.mode === "player") return "idle";
  return a.spot?.pose ?? "idle";
}

function bubble(
  p: Pen,
  ctx: CanvasRenderingContext2D,
  a: Actor,
  bot: OfficeBot,
  t: number,
  s: number,
) {
  const x = a.x;
  const y = a.y - headRoom(a, bot.look) - 6;
  if (a.place === "nap") {
    ctx.font = `700 ${Math.round(7 * s)}px monospace`;
    ctx.fillStyle = "#d9ccff";
    for (let i = 0; i < 3; i++) {
      const u = (t / 2600 + i / 3) % 1;
      ctx.globalAlpha = 1 - u;
      ctx.fillText(
        i === 2 ? "Z" : "z",
        Math.round((x + 6 + i * 3 + u * 4) * s),
        Math.round((a.y - 22 - u * 12) * s),
      );
    }
    ctx.globalAlpha = 1;
    return;
  }
  if (a.path.length) return;
  const box = (bg: string, lift = 0) => {
    p(x - 7, y - 7 - lift, 14, 11, INK);
    p(x - 6, y - 6 - lift, 12, 9, bg);
    p(x - 6, y - 6 - lift, 12, 1, "rgba(255,255,255,.35)");
    p(x - 2, y + 4 - lift, 4, 1, INK);
    p(x - 1, y + 5 - lift, 2, 1, INK);
    p(x - 1, y + 3 - lift, 2, 1, bg);
  };
  const bounce = Math.floor(t / 400) % 2;
  if (bot.status === "working" && a.place === "desk") {
    box("#ffffff");
    for (let i = 0; i < 3; i++) {
      const on = Math.floor(t / 250) % 4 > i;
      p(x - 5 + i * 4, y - 3, 2, 3, on ? "#2fae74" : "#c9c4d6");
    }
  } else if (bot.status === "waiting") {
    box("#3f8cff", bounce);
    p(x - 1, y - 5 - bounce, 2, 4, "#ffffff");
    p(x - 1, y - bounce, 2, 2, "#ffffff");
  } else if (bot.status === "blocked") {
    box("#ef4444", bounce);
    for (let i = 0; i < 5; i++) {
      p(x - 3 + i, y - 4 + i - bounce, 2, 1, "#ffffff");
      p(x + 1 - i, y - 4 + i - bounce, 2, 1, "#ffffff");
    }
  } else if (
    a.place === "kitchen" ||
    (a.place === "desk" && bot.status === "idle")
  ) {
    box("#ffffff");
    p(x - 3, y - 2, 4, 4, "#8b5a2b");
    p(x - 3, y - 2, 4, 1, "#c08a52");
    p(x + 1, y - 1, 1, 2, "#8b5a2b");
    if (Math.floor(t / 500) % 2) p(x - 2, y - 4, 1, 1, "#c9c4d6");
  } else if (a.place === "lounge") {
    box("#ffffff");
    p(x - 1, y - 3, 1, 5, "#7c5cff");
    p(x - 3, y + 1, 3, 1, "#7c5cff");
    p(x, y - 3, 3, 1, "#7c5cff");
  }
}

type Box = [number, number, number, number];

// Draws a name tag unless it would cover one already drawn; `force` tags
// (you, the selected bot, the one next to you) always draw. A `dot` puts a
// status light before the label. Returns whether it drew.
function nameTag(
  ctx: CanvasRenderingContext2D,
  drawn: Box[],
  label: string,
  x: number,
  y: number,
  f: Pick<FrameInput, "s" | "dpr" | "font">,
  tone: "plain" | "selected" | "player",
  force: boolean,
  dot?: string,
): boolean {
  const size = labelPx(f.s, f.dpr);
  ctx.font = `600 ${size}px ${f.font}`;
  const dotW = dot ? size * 0.55 + 2 * f.dpr : 0;
  const w = ctx.measureText(label).width + dotW;
  const padX = 4 * f.dpr;
  const h = size + 4 * f.dpr;
  const cx = Math.round(x * f.s);
  const top = Math.round(y * f.s);
  const box: Box = [cx - w / 2 - padX, top, w + padX * 2, h];
  const hits = (b: Box) =>
    box[0] < b[0] + b[2] &&
    b[0] < box[0] + box[2] &&
    box[1] < b[1] + b[3] &&
    b[1] < box[1] + box[3];
  if (!force && drawn.some(hits)) return false;
  drawn.push(box);
  ctx.fillStyle =
    tone === "selected"
      ? "#ffd166"
      : tone === "player"
        ? "#7c5cff"
        : "rgba(24,18,36,.9)";
  ctx.beginPath();
  ctx.roundRect(box[0], box[1], box[2], box[3], 3.5 * f.dpr);
  ctx.fill();
  if (tone === "plain") {
    ctx.strokeStyle = "rgba(255,255,255,.2)";
    ctx.lineWidth = f.dpr;
    ctx.stroke();
  }
  if (dot) {
    ctx.fillStyle = dot;
    ctx.beginPath();
    ctx.arc(box[0] + padX + size * 0.275, top + h / 2, size * 0.275, 0, 7);
    ctx.fill();
  }
  ctx.fillStyle = tone === "selected" ? "#1d1626" : "#ffffff";
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  ctx.fillText(label, cx + dotW / 2, top + h / 2 + 0.5 * f.dpr);
  ctx.textAlign = "start";
  return true;
}

// The last resort for a crowded spot: just the status light, so no bot is
// ever left without a mark.
function statusPip(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  f: Pick<FrameInput, "s" | "dpr">,
  color: string,
) {
  const r = 2.6 * f.dpr;
  const cx = Math.round(x * f.s);
  const cy = Math.round(y * f.s) + r + f.dpr;
  ctx.fillStyle = "rgba(29,22,38,.85)";
  ctx.beginPath();
  ctx.arc(cx, cy, r + 1.2 * f.dpr, 0, 7);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, 7);
  ctx.fill();
}

// A small brass plaque on the tag's left edge: this bot sits in a space.
function plaque(
  ctx: CanvasRenderingContext2D,
  box: Box,
  f: Pick<FrameInput, "dpr">,
) {
  const w = 5 * f.dpr;
  const h = Math.max(4 * f.dpr, box[3] - 4 * f.dpr);
  const x = box[0] - w - 2 * f.dpr;
  const y = box[1] + (box[3] - h) / 2;
  ctx.fillStyle = "#e2b15a";
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 1.5 * f.dpr);
  ctx.fill();
  ctx.fillStyle = "#7a5a1c";
  ctx.fillRect(x + 1.5 * f.dpr, y + h / 2 - 0.5 * f.dpr, w - 3 * f.dpr, f.dpr);
}

function shortName(name: string): string {
  const first =
    name
      .split(/\s+[·(|-]\s*/)
      .map((part) => part.trim())
      .find(Boolean) ?? name.trim();
  return first.length > 16 ? `${first.slice(0, 15)}…` : first;
}

function initialOf(name: string): string {
  const letter = [...name.trim()].find((ch) => /[\p{L}\p{N}]/u.test(ch));
  return (letter ?? "?").toUpperCase();
}

function dirToward(
  from: { x: number; y: number },
  to: { x: number; y: number },
): Dir {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? "right" : "left";
  return dy > 0 ? "down" : "up";
}

// Where a bot is drawn: its avatar when it is in, else its desk, cabinet
// or rack. `top` is the clear space above it for marks.
function anchorOf(f: FrameInput, id: string) {
  const a = f.sim.actors.get(id);
  if (a && !a.hidden) {
    const bot = f.bots.get(id);
    return {
      x: a.x,
      y: a.y,
      top: a.y - headRoom(a, bot?.look) - 6,
      actor: a,
    };
  }
  const st = f.world.stations.get(id);
  if (!st) return null;
  return {
    x: (st.x + st.w / 2) * 16,
    y: st.y * 16 + 12,
    top: st.y * 16 - 20,
    actor: null,
  };
}

function ring(
  ctx: CanvasRenderingContext2D,
  s: number,
  x: number,
  y: number,
  r: number,
  color: string,
  alpha: number,
) {
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1, 1.2 * s);
  ctx.beginPath();
  ctx.ellipse(x * s, (y - 1) * s, r * s, r * 0.55 * s, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function badge(
  p: Pen,
  x: number,
  y: number,
  bg: string,
  mark: "check" | "bang",
) {
  p(x - 5, y - 5, 10, 10, "#1d1626");
  p(x - 4, y - 4, 8, 8, bg);
  if (mark === "check") {
    p(x - 3, y, 1, 1, "#ffffff");
    p(x - 2, y + 1, 1, 1, "#ffffff");
    p(x - 1, y + 2, 1, 1, "#ffffff");
    p(x, y + 1, 1, 1, "#ffffff");
    p(x + 1, y, 1, 1, "#ffffff");
    p(x + 2, y - 1, 1, 1, "#ffffff");
    p(x + 3, y - 2, 1, 1, "#ffffff");
  } else {
    p(x - 1, y - 3, 2, 4, "#ffffff");
    p(x - 1, y + 2, 2, 1, "#ffffff");
  }
}

// A status change in the last few seconds: a check and confetti for work
// that finished, a ping for a new ask, a red ring for a new error. Without
// motion the mark is still there, it just doesn't move.
function drawEffect(
  ctx: CanvasRenderingContext2D,
  p: Pen,
  f: FrameInput,
  id: string,
  effect: Effect,
) {
  const age = f.now - effect.at;
  if (age < 0 || age >= EFFECT_MS) return;
  const at = anchorOf(f, id);
  if (!at) return;
  const fade = Math.min(1, (EFFECT_MS - age) / 600);
  const s = f.s;
  if (effect.kind === "done") {
    const rise = f.motion ? Math.min(1, age / 260) : 1;
    ctx.globalAlpha = fade;
    badge(p, at.x, at.top - 4 - rise * 4, "#2fae74", "check");
    ctx.globalAlpha = 1;
    const u = age / 1300;
    if (f.motion && u < 1) {
      for (let i = 0; i < 12; i++) {
        const angle = (i / 12) * Math.PI * 2 + (id.length % 7);
        const reach = 10 + ((i * 7) % 9);
        ctx.globalAlpha = 1 - u;
        p(
          at.x + Math.cos(angle) * reach * u,
          at.top - 6 - Math.sin(angle) * reach * u + 18 * u * u,
          i % 3 === 0 ? 2 : 1,
          2,
          CONFETTI[i % CONFETTI.length] ?? "#ffd166",
        );
      }
      ctx.globalAlpha = 1;
    }
    return;
  }
  const color = effect.kind === "ping" ? "#8ebfff" : "#ff6d6d";
  if (f.motion) {
    for (let i = 0; i < 2; i++) {
      const u = (age / 1000 + i / 2) % 1;
      ring(ctx, s, at.x, at.y, 7 + u * 15, color, (1 - u) * fade);
    }
  } else {
    ring(ctx, s, at.x, at.y, 15, color, fade);
  }
  // Seated avatars already hold up a bubble; a cabinet, a rack or a bot on
  // its way to the desk gets the mark here.
  if (effect.kind === "alert" && (!at.actor || at.actor.path.length)) {
    ctx.globalAlpha = fade;
    badge(p, at.x, at.top - 6, "#ff5a5a", "bang");
    ctx.globalAlpha = 1;
  }
}

function roomCounts(f: FrameInput): Map<number, RoomCounts> {
  const { world, sim } = f;
  const out = new Map<number, RoomCounts>();
  const bump = (tileX: number, tileY: number, bot: OfficeBot) => {
    const index = world.roomOf[tileY * world.cols + tileX] ?? -1;
    if (index < 0) return;
    const c = out.get(index) ?? { working: 0, waiting: 0, blocked: 0, here: 0 };
    c.here += 1;
    if (bot.status === "working") c.working += 1;
    else if (bot.status === "waiting") c.waiting += 1;
    else if (bot.status === "blocked") c.blocked += 1;
    out.set(index, c);
  };
  for (const a of sim.actors.values()) {
    const bot = f.bots.get(a.id);
    if (!bot || a.hidden) continue;
    bump(Math.floor(a.x / 16), Math.floor((a.y - 1) / 16), bot);
  }
  for (const st of world.stations.values()) {
    if (st.kind === "desk") continue;
    const bot = f.bots.get(st.botId);
    if (bot) bump(st.x, st.y, bot);
  }
  return out;
}

const SPEECH_W = 92;
const SPEECH_LINES = 3;

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxW: number) {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width <= maxW || !line) line = next;
    else {
      lines.push(line);
      line = word;
    }
    if (lines.length === SPEECH_LINES) break;
  }
  if (lines.length < SPEECH_LINES && line) lines.push(line);
  if (lines.length === SPEECH_LINES && words.join(" ") !== lines.join(" ")) {
    lines[SPEECH_LINES - 1] =
      `${lines[SPEECH_LINES - 1]!.replace(/.{2}$/, "")}…`;
  }
  return lines;
}

// A speech bubble with wrapped text, its tail pointing down at (x, y).
// `taken` holds the bubbles already drawn this frame; a new one that would
// cover any of them moves up until it is clear.
function speech(
  ctx: CanvasRenderingContext2D,
  p: Pen,
  s: number,
  dpr: number,
  font: string,
  x: number,
  y: number,
  text: string,
  taken: Box[],
) {
  const size = labelPx(s, dpr);
  ctx.font = `500 ${size}px ${font}`;
  // Zoomed far out the bubble keeps a readable width on screen.
  const maxW = Math.max(SPEECH_W * s, 150 * dpr);
  const lines = wrapLines(ctx, text, maxW - 10 * s);
  const w =
    Math.min(
      maxW,
      Math.max(...lines.map((l) => ctx.measureText(l).width)) + 10 * s,
    ) / s;
  const lineH = size * 1.25;
  const h = (lines.length * lineH + 8 * s) / s;
  const left = x - w / 2;
  let top = y - h - 3;
  const overlaps = (b: Box) =>
    left < b[0] + b[2] &&
    b[0] < left + w &&
    top < b[1] + b[3] &&
    b[1] < top + h;
  for (let guard = 0; guard < 8 && taken.some(overlaps); guard++) {
    top = Math.min(...taken.filter(overlaps).map((b) => b[1])) - h - 2;
  }
  taken.push([left, top, w, h]);
  const tailY = top + h;
  p(left - 1, top - 1, w + 2, h + 2, "#1d1626");
  p(left, top, w, h, "#ffffff");
  p(x - 2, tailY, 4, 1, "#1d1626");
  p(x - 1, tailY, 2, 1, "#ffffff");
  p(x - 1, tailY + 1, 2, 1, "#1d1626");
  p(x - 1, tailY + 1, 2, 1, "#ffffff");
  p(x, tailY + 2, 1, 1, "#1d1626");
  ctx.fillStyle = "#1d1626";
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  lines.forEach((line, i) => {
    ctx.fillText(
      line,
      Math.round((left + 5) * s),
      Math.round((top + 4) * s + i * lineH),
    );
  });
  ctx.textBaseline = "middle";
}

export function renderWorld(ctx: CanvasRenderingContext2D, f: FrameInput) {
  const { world, sim, s } = f;
  const t = f.motion ? f.t : 0;
  const p = penFor(ctx, s);
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.drawImage(f.staticLayer, 0, 0);

  const lampsOn = f.phase !== "day";
  const dark = f.phase === "night";
  const scene = sceneOf(world);
  const roomAt = (item: Furniture) =>
    world.rooms[world.roomOf[item.y * world.cols + item.x] ?? -1];
  const litDesks = new Set<string>();
  // Any piece of furniture as it looks right now: its screen lit, its
  // drawer open, its animation on the current frame.
  const drawLive = (item: Furniture) => {
    if (item.kind === "desk") {
      const lit = litDesks.has(`${item.x},${item.y}`);
      drawDesk(ctx, s, item.x, item.y, lit, lampsOn);
      drawDeskChair(ctx, s, item.x, item.y);
      return;
    }
    if (item.kind === "cabinet" || item.kind === "rack") {
      for (const st of world.stations.values()) {
        if (st.x !== item.x || st.y !== item.y) continue;
        const bot = f.bots.get(st.botId);
        if (item.kind === "cabinet") {
          drawCabinet(ctx, s, p, st.x * 16, st.y * 16, bot, t);
        } else {
          drawRack(ctx, s, p, st.x * 16, st.y * 16, bot, t);
        }
      }
      return;
    }
    furnitureSprite(ctx, s, p, item, roomAt(item), lampsOn, t);
  };
  for (const item of scene.moving) drawLive(item);

  for (const st of world.stations.values()) {
    const bot = f.bots.get(st.botId);
    if (st.kind === "desk") {
      const actor = sim.actors.get(st.botId);
      const present = !!actor && !actor.hidden && actor.place === "desk";
      const lit =
        !!bot && present && bot.status !== "idle" && bot.status !== "offline";
      if (lit) {
        const glow =
          bot.status === "working"
            ? "94,224,160"
            : bot.status === "waiting"
              ? "110,170,255"
              : bot.status === "blocked"
                ? "255,109,109"
                : "195,177,255";
        const gx = (st.x + 1.4) * 16 * s;
        const gy = (st.y * 16 - 4) * s;
        const halo = ctx.createRadialGradient(gx, gy, 0, gx, gy, 24 * s);
        halo.addColorStop(0, `rgba(${glow},${dark ? 0.34 : 0.22})`);
        halo.addColorStop(1, `rgba(${glow},0)`);
        ctx.fillStyle = halo;
        ctx.fillRect(gx - 24 * s, gy - 24 * s, 48 * s, 48 * s);
        litDesks.add(`${st.x},${st.y}`);
        drawDesk(ctx, s, st.x, st.y, true, lampsOn);
      }
    } else if (st.kind === "cabinet") {
      drawCabinet(ctx, s, p, st.x * 16, st.y * 16, bot, t);
    } else {
      drawRack(ctx, s, p, st.x * 16, st.y * 16, bot, t);
    }
  }

  const visible = [...sim.actors.values()]
    .filter((a) => !a.hidden)
    .sort((a, b) => a.y - b.y);
  const selectedActor = f.selectedId ? sim.actors.get(f.selectedId) : null;
  const selectedStation = f.selectedId
    ? world.stations.get(f.selectedId)
    : null;
  const spot =
    selectedActor && !selectedActor.hidden
      ? { x: selectedActor.x, y: selectedActor.y }
      : selectedStation
        ? { x: (selectedStation.x + 1) * 16, y: selectedStation.y * 16 + 12 }
        : null;
  if (spot) {
    const r = 14 + Math.sin(t / 300) * 1.5;
    ctx.save();
    ctx.globalAlpha = 0.3;
    ctx.fillStyle = "#ffd166";
    ctx.beginPath();
    ctx.ellipse(
      spot.x * s,
      (spot.y - 1) * s,
      r * s,
      r * 0.55 * s,
      0,
      0,
      Math.PI * 2,
    );
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = "#ffd166";
    ctx.lineWidth = Math.max(1.5, 1.2 * s);
    ctx.stroke();
    ctx.restore();
  }

  for (const id of f.fresh) {
    const bot = f.bots.get(id);
    const at = anchorOf(f, id);
    if (!bot || !at || f.dim(bot)) continue;
    if (f.motion) {
      const u = (t / 1500 + (id.length % 5) / 5) % 1;
      ring(ctx, s, at.x, at.y, 9 + u * 12, "#8ebfff", 1 - u);
    }
    ring(ctx, s, at.x, at.y, 11, "#8ebfff", 0.9);
  }

  const you = sim.player;
  const covers = seatCovers(world);
  for (const a of visible) {
    if (a.id === ROOMBA_ID) {
      drawRoomba(ctx, s, a.x, a.y - 2, t);
      continue;
    }
    const isPlayer = a.id === PLAYER_ID;
    const bot = f.bots.get(a.id);
    if (!isPlayer && !bot) continue;
    const faded = !!bot && f.dim(bot);
    const pose = poseOf(a);
    // Anyone on their feet turns to "You" when you walk up, and waves.
    const greets =
      !isPlayer &&
      !faded &&
      (pose === "idle" || pose === "stand" || pose === "smoke") &&
      Math.hypot(a.x - you.x, a.y - you.y) < GREET_RANGE;
    const effect = f.sim.effects.get(a.id);
    const shakeAge = effect?.kind === "alert" ? f.now - effect.at : -1;
    const ax =
      f.motion && shakeAge >= 0 && shakeAge < 700
        ? a.x + Math.round(Math.sin(shakeAge / 28) * 1.5)
        : a.x;
    const ring =
      a.id === f.selectedId
        ? "#ffd166"
        : a.id === f.hoverId || a.id === f.nearId
          ? "#ffffff"
          : null;
    if (ring && a.place !== "nap") {
      ctx.globalAlpha = 0.85;
      p(a.x - 8, a.y - 1, 16, 1, ring);
      p(a.x - 7, a.y, 14, 1, ring);
      p(a.x - 8, a.y - 2, 1, 1, ring);
      p(a.x + 7, a.y - 2, 1, 1, ring);
      ctx.globalAlpha = 1;
    }
    ctx.globalAlpha = faded ? 0.3 : 1;
    const cover =
      pose === "sit" && a.dir === "up" && a.spot
        ? covers.get(a.spot.key)
        : undefined;
    const state = {
      dir: greets ? dirToward(a, you) : a.dir,
      frame: a.path.length ? (Math.floor(a.stride / 5) % 2) + 1 : 0,
      pose,
      status: bot?.status ?? ("player" as const),
      t: t + ((a.id.length * 97) % 400),
      back: undefined,
    };
    // An agent is drawn as its own character: an owl in its outfit, a round
    // creature, or the head of its picture on a body. Everyone else is one
    // of the office's people.
    const character = characterOf(bot?.look);
    const head = headOf(bot?.look);
    if (character) {
      drawCharacter(ctx, s, character, ax, cover ? a.y - 7 : a.y, state);
    } else if (head) {
      drawAvatar(ctx, s, head, ax, a.y, state);
    } else {
      drawStaff(
        ctx,
        s,
        isPlayer ? PLAYER_LOOK : staffLook(bot?.name ?? a.id),
        ax,
        a.y,
        state,
      );
    }
    if (cover) {
      drawSprite(ctx, s, cover.sprite, cover.x, cover.y, {
        variant: cover.variant,
      });
    }
    // Whatever stands south of this actor is in front of them: draw it
    // again over the patch they cover.
    if (a.place !== "nap") {
      const feet = a.y;
      const reach = head ? 13 : 10;
      let clipped = false;
      for (const item of scene.solid) {
        const bottom = (item.y + item.h) * 16;
        if (bottom <= feet + 2 || item.y * 16 - 48 > feet) continue;
        if (
          item.x * 16 - 4 > a.x + reach - 1 ||
          (item.x + item.w) * 16 + 4 < a.x - reach + 1
        ) {
          continue;
        }
        if (!clipped) {
          clipped = true;
          ctx.save();
          ctx.beginPath();
          ctx.rect(
            Math.round((a.x - reach) * s),
            Math.round((feet - 34) * s),
            Math.round(reach * 2 * s),
            Math.round(37 * s),
          );
          ctx.clip();
        }
        drawLive(item);
      }
      if (clipped) ctx.restore();
    }
    if (greets && bot && pose !== "smoke" && !you.path.length) {
      const limb = character
        ? characterLimb(character)
        : head
          ? avatarLimb(head)
          : { sleeve: "#3c678a", hand: "#f5d4b4" };
      const up = character ? 0 : 6;
      const lift = Math.floor((t + a.id.length * 90) / 220) % 2;
      p(ax + 6, a.y - 13 - up, 1, 4, "#1d1626");
      p(ax + 5, a.y - 12 - up, 1, 3, limb.sleeve);
      p(ax + 5 + lift, a.y - 16 - up, 3, 3, "#1d1626");
      p(ax + 6 + lift, a.y - 15 - up, 1, 1, limb.hand);
    }
    ctx.globalAlpha = 1;
  }

  const onCourt = (key: string | undefined) =>
    key
      ? visible.find((a) => a.spot?.key === key && !a.path.length)
      : undefined;
  const left = onCourt(world.spots.court[0]?.key);
  const right = onCourt(world.spots.court[1]?.key);
  if (left && right) {
    const u = (t / 1600) % 1;
    const tri = u < 0.5 ? u * 2 : 2 - u * 2;
    const bx = left.x + 10 + tri * (right.x - left.x - 20);
    const hop = Math.abs(Math.sin(tri * Math.PI));
    p(bx - 1, left.y - 1, 3, 1, "rgba(0,0,0,.3)");
    p(bx - 1, left.y - 10 - hop * 14, 3, 3, "#e7f25a");
    p(bx - 1, left.y - 10 - hop * 14, 3, 1, "#ffffff");
  }

  // Outside daytime the dark falls over the room and everyone in it; the
  // marks above stay bright.
  if (f.shade) ctx.drawImage(f.shade, 0, 0);

  const fixtureNames = fixtureTags(world);
  // One name tag's height in world pixels: how far a dropped name sits.
  const tagDrop = (labelPx(f.s, f.dpr) + 5 * f.dpr) / s;
  const tags: {
    a: Pick<Actor, "x" | "y">;
    id?: string;
    label: string;
    y: number;
    tone: "plain" | "selected" | "player";
    rank: number;
    // The widest the label may be, in world pixels.
    maxW?: number;
  }[] = [];
  for (const a of visible) {
    if (a.id === ROOMBA_ID) continue;
    if (a.id === PLAYER_ID) {
      tags.push({ a, label: "You", y: a.y + 3, tone: "player", rank: 0 });
      continue;
    }
    const bot = f.bots.get(a.id);
    if (!bot || f.dim(bot)) continue;
    bubble(p, ctx, a, bot, t, s);
    const selected = a.id === f.selectedId;
    tags.push({
      a,
      id: a.id,
      label: selected ? bot.name : shortName(bot.name),
      y: a.place === "nap" ? a.y + 12 : a.place === "desk" ? a.y + 5 : a.y + 3,
      tone: selected ? "selected" : "plain",
      rank: selected ? 1 : a.id === f.nearId ? 2 : a.place === "desk" ? 3 : 4,
    });
  }
  for (const st of world.stations.values()) {
    if (st.kind === "desk") continue;
    const bot = f.bots.get(st.botId);
    if (!bot || f.dim(bot)) continue;
    const selected = st.botId === f.selectedId;
    const fit = fixtureNames.get(st.botId);
    tags.push({
      a: { x: (st.x + st.w / 2) * 16, y: st.y * 16 + 14 },
      id: st.botId,
      label: bot.name,
      y: st.y * 16 + 17 + (fit?.drop && !selected ? tagDrop : 0),
      tone: selected ? "selected" : "plain",
      rank: selected ? 1 : 3,
      maxW: selected ? undefined : (fit?.maxW ?? 120),
    });
  }
  const drawn: Box[] = [];
  ctx.font = `600 ${labelPx(f.s, f.dpr)}px ${f.font}`;
  for (const tag of tags) {
    if (tag.maxW === undefined) continue;
    const room = tag.maxW * s - 14 * f.dpr;
    let label = tag.label;
    while (label.length > 2 && ctx.measureText(label).width > room) {
      label = `${label.slice(0, -2).trimEnd()}…`;
    }
    tag.label = label;
  }
  for (const tag of tags.sort((x, y) => x.rank - y.rank || x.a.y - y.a.y)) {
    const tagBot = tag.id ? f.bots.get(tag.id) : undefined;
    const full = nameTag(
      ctx,
      drawn,
      tag.label,
      tag.a.x,
      tag.y,
      f,
      tag.tone,
      tag.rank <= 2,
      tagBot ? STATUS_LED[tagBot.status] : undefined,
    );
    if (full && tag.id && f.plaques.has(tag.id)) {
      plaque(ctx, drawn[drawn.length - 1]!, f);
    }
    // No room for the name: an initial and a status light, or at least
    // the light.
    const bot = tagBot;
    if (full || !bot) continue;
    const led = STATUS_LED[bot.status];
    const small = nameTag(
      ctx,
      drawn,
      initialOf(bot.name),
      tag.a.x,
      tag.y,
      f,
      "plain",
      false,
      led,
    );
    if (!small) statusPip(ctx, tag.a.x, tag.y, f, led);
  }

  for (const [id, effect] of sim.effects) {
    const bot = f.bots.get(id);
    if (bot && !f.dim(bot)) drawEffect(ctx, p, f, id, effect);
  }

  const picked = f.selectedId ? anchorOf(f, f.selectedId) : null;
  if (picked) {
    const hop = Math.round(Math.abs(Math.sin(t / 260)) * 3);
    const ay = picked.top - 14 - hop;
    p(picked.x - 5, ay - 1, 10, 5, INK);
    p(picked.x - 3, ay + 4, 6, 2, INK);
    p(picked.x - 1, ay + 6, 2, 2, INK);
    p(picked.x - 4, ay, 8, 3, "#ffd166");
    p(picked.x - 2, ay + 3, 4, 2, "#ffd166");
    p(picked.x - 1, ay + 5, 2, 1, "#ffd166");
    p(picked.x - 4, ay, 8, 1, "#fff0b8");
  }

  // Signs hang on the wall above fixtures and bubbles, so they stay legible.
  drawSigns(ctx, world, s, f.font, f.dpr, roomCounts(f));

  // What the player can hear: nearby bots say what they're on, nearest
  // last so it lands on top, each bubble pushed up clear of the others.
  const said: Box[] = [];
  for (const id of [...f.speaking].reverse()) {
    const a = sim.actors.get(id);
    const bot = f.bots.get(id);
    if (!a || a.hidden || !bot || f.dim(bot)) continue;
    const line =
      bot.currentTask ??
      bot.recentActivity[0]?.text ??
      (bot.status === "idle" ? "Taking a breather." : "Nothing to report.");
    speech(
      ctx,
      p,
      s,
      f.dpr,
      f.font,
      a.x,
      a.y - headRoom(a, f.bots.get(a.id)?.look) - 8,
      line,
      said,
    );
  }

  // Cigarette smoke for everyone standing at the dumpster.
  for (const a of visible) {
    if (a.path.length || a.spot?.pose !== "smoke") continue;
    const side = a.dir === "right" ? 3 : -3;
    for (let i = 0; i < 2; i++) {
      const u = (t / 1600 + i / 2 + (a.id.length % 5) / 5) % 1;
      ctx.globalAlpha = 0.45 * (1 - u);
      ctx.fillStyle = "#d9dde6";
      ctx.beginPath();
      ctx.arc(
        (a.x + side + Math.sin(u * 6) * 1.5) * s,
        (a.y - 19 - u * 14) * s,
        (1.2 + u * 2.2) * s,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // Replay: last night's lines, one at a time, over whoever said them.
  if (f.replay?.lines.length) {
    const lines = f.replay.lines;
    const index = Math.min(f.replay.index, lines.length - 1);
    const replayed: Box[] = [];
    const show = (line: ReplayLine | undefined, alpha: number) => {
      if (!line) return;
      const a = actorForSpeaker(sim, line.speakerId);
      if (!a || a.hidden) return;
      ctx.globalAlpha = alpha;
      speech(
        ctx,
        p,
        s,
        f.dpr,
        f.font,
        a.x,
        a.y - headRoom(a, f.bots.get(a.id)?.look) - 8,
        `${line.speaker}: ${line.text}`,
        replayed,
      );
      ctx.globalAlpha = 1;
    };
    show(lines[index], 1);
    if (index > 0) show(lines[index - 1], 0.55);
  }

  const near = f.nearId ? sim.actors.get(f.nearId) : undefined;
  if (near && f.nearId !== f.selectedId) {
    const label = f.touch ? "Tap" : "Enter";
    const size = labelPx(s, f.dpr, 5);
    ctx.font = `700 ${size}px ${f.font}`;
    const w = ctx.measureText(label).width / s + 6;
    const h = size / s + 4;
    const x = near.x;
    const y = near.y - headRoom(near, f.bots.get(near.id)?.look) - 10 - h / 2;
    p(x - w / 2 - 1, y - h / 2 - 1, w + 2, h + 2, "#1d1626");
    p(x - w / 2, y - h / 2, w, h, "#ffffff");
    ctx.fillStyle = "#1d1626";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, Math.round(x * s), Math.round(y * s));
    ctx.textAlign = "start";
  }
}
