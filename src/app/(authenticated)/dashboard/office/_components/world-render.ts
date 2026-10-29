import type { OfficeBot } from "./office-model";
import {
  avatarSpec,
  drawAvatar,
  drawRoomba,
  PLAYER_SPEC,
  type Pose,
} from "./sprites";
import { drawCabinet, drawRack } from "./fixtures";
import { drawSigns, penFor, type Pen, type RoomCounts } from "./world-tiles";
import type { World } from "./world-layout";
import { PLAYER_ID, ROOMBA_ID, type Actor, type WorldSim } from "./world-sim";

// One frame of the office: the cached static layer, desk screens, then
// every avatar sorted by depth, then speech bubbles and name tags on top.

export type FrameInput = {
  world: World;
  sim: WorldSim;
  staticLayer: HTMLCanvasElement;
  s: number;
  dpr: number;
  t: number;
  bots: Map<string, OfficeBot>;
  selectedId: string | null;
  hoverId: string | null;
  nearId: string | null;
  dim: (bot: OfficeBot) => boolean;
  font: string;
  // Bots close enough to the player to speak, nearest first.
  speaking: string[];
  // Last night's conversation playing back at the dumpster, if on.
  replay: { lines: ReplayLine[]; live: boolean; startedAt: number } | null;
  // Bots the viewer seated in a space: a small plaque hangs by the tag.
  plaques: Set<string>;
};

export type ReplayLine = { speakerId: string; speaker: string; text: string };
const REPLAY_STEP_MS = 4_800;

// Smoke break participant ids map onto office bots: the house models are
// "app:model:*" residents, everyone else is their own id.
function actorForSpeaker(sim: WorldSim, speakerId: string): Actor | undefined {
  return (
    sim.actors.get(speakerId) ??
    sim.actors.get(speakerId.replace(/^model:/, "app:model:"))
  );
}

function screen(
  p: Pen,
  x: number,
  y: number,
  bot: OfficeBot | undefined,
  present: boolean,
  t: number,
) {
  const sx = x * 16 + 9;
  const sy = y * 16 - 3;
  if (!bot || !present) {
    p(sx, sy, 14, 9, "#10131a");
    return;
  }
  const seed = (x * 7 + y * 13) % 5;
  switch (bot.status) {
    case "working": {
      p(sx, sy, 14, 9, Math.sin(t / 380) > 0 ? "#0a2b1f" : "#0c3324");
      const f = Math.floor(t / 220);
      for (let row = 0; row < 3; row++) {
        const w = 2 + ((f * (row + 1) + seed + row) % 9);
        p(sx + 1, sy + 1 + row * 3, Math.min(11, w), 1, "#7dffc3");
      }
      break;
    }
    case "waiting":
      p(sx, sy, 14, 9, "#14233d");
      if (Math.floor(t / 500) % 2) {
        p(sx + 5, sy + 1, 4, 1, "#8ebfff");
        p(sx + 8, sy + 2, 1, 2, "#8ebfff");
        p(sx + 6, sy + 4, 2, 1, "#8ebfff");
        p(sx + 6, sy + 6, 2, 1, "#8ebfff");
      }
      break;
    case "blocked": {
      p(sx, sy, 14, 9, Math.floor(t / 300) % 2 ? "#4a1414" : "#2e0d0d");
      for (let i = 0; i < 5; i++) {
        p(sx + 4 + i, sy + 2 + i, 1, 1, "#ff8080");
        p(sx + 8 - i, sy + 2 + i, 1, 1, "#ff8080");
      }
      break;
    }
    default: {
      p(sx, sy, 14, 9, "#141a24");
      const u = (t / 2400 + seed / 5) % 1;
      const tri = u < 0.5 ? u * 2 : 2 - u * 2;
      p(
        sx + 1 + Math.round(tri * 11),
        sy + 1 + Math.round(((t / 1700 + seed) % 1) * 6),
        1,
        1,
        "#e2b15a",
      );
    }
  }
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
  const y = a.y - (a.place === "desk" ? 38 : 25);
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
  const box = (bg: string) => {
    p(x - 6, y - 5, 12, 8, "#1d1626");
    p(x - 5, y - 4, 10, 6, bg);
    p(x - 1, y + 3, 2, 1, "#1d1626");
    p(x - 1, y + 2, 2, 1, bg);
  };
  const bounce = Math.floor(t / 400) % 2;
  if (bot.status === "working" && a.place === "desk") {
    box("#ffffff");
    for (let i = 0; i < 3; i++) {
      const on = Math.floor(t / 250) % 4 > i;
      p(x - 4 + i * 3, y - 1, 2, 2, on ? "#3f3a55" : "#c9c4d6");
    }
  } else if (bot.status === "waiting") {
    p(x - 6, y - 5 - bounce, 12, 9, "#1d1626");
    p(x - 5, y - 4 - bounce, 10, 7, "#5aa2ff");
    p(x - 1, y - 3 - bounce, 2, 3, "#ffffff");
    p(x - 1, y + 1 - bounce, 2, 1, "#ffffff");
  } else if (bot.status === "blocked") {
    p(x - 6, y - 5 - bounce, 12, 9, "#1d1626");
    p(x - 5, y - 4 - bounce, 10, 7, "#ff5a5a");
    p(x - 1, y - 3 - bounce, 2, 3, "#ffffff");
    p(x - 1, y + 1 - bounce, 2, 1, "#ffffff");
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
// (you, the selected bot, the one next to you) always draw.
function nameTag(
  ctx: CanvasRenderingContext2D,
  drawn: Box[],
  label: string,
  x: number,
  y: number,
  f: Pick<FrameInput, "s" | "dpr" | "font">,
  tone: "plain" | "selected" | "player",
  force: boolean,
) {
  const size = Math.round(Math.max(5.2 * f.s, 9.5 * f.dpr));
  ctx.font = `600 ${size}px ${f.font}`;
  const w = ctx.measureText(label).width;
  const padX = 3 * f.dpr;
  const h = size + 3 * f.dpr;
  const cx = Math.round(x * f.s);
  const top = Math.round(y * f.s);
  const box: Box = [cx - w / 2 - padX, top, w + padX * 2, h];
  const hits = (b: Box) =>
    box[0] < b[0] + b[2] &&
    b[0] < box[0] + box[2] &&
    box[1] < b[1] + b[3] &&
    b[1] < box[1] + box[3];
  if (!force && drawn.some(hits)) return;
  drawn.push(box);
  ctx.fillStyle =
    tone === "selected"
      ? "#ffd166"
      : tone === "player"
        ? "#7c5cff"
        : "rgba(29,22,38,.78)";
  ctx.beginPath();
  ctx.roundRect(box[0], box[1], box[2], box[3], 3 * f.dpr);
  ctx.fill();
  ctx.fillStyle = tone === "selected" ? "#1d1626" : "#ffffff";
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  ctx.fillText(label, cx, top + h / 2 + 0.5 * f.dpr);
  ctx.textAlign = "start";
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
  return first.length > 12 ? `${first.slice(0, 11)}…` : first;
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
  font: string,
  x: number,
  y: number,
  text: string,
  taken: Box[],
) {
  const size = Math.round(Math.max(5.2 * s, 9.5));
  ctx.font = `500 ${size}px ${font}`;
  const maxW = SPEECH_W * s;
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
  const { world, sim, s, t } = f;
  const p = penFor(ctx, s);
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.drawImage(f.staticLayer, 0, 0);

  for (const st of world.stations.values()) {
    const bot = f.bots.get(st.botId);
    if (st.kind === "desk") {
      const actor = sim.actors.get(st.botId);
      const present = !!actor && !actor.hidden && actor.place === "desk";
      screen(p, st.x, st.y, bot, present, t);
    } else if (st.kind === "cabinet") {
      drawCabinet(p, st.x * 16, st.y * 16 - 14, bot, t);
    } else {
      drawRack(p, st.x * 16, st.y * 16 - 14, bot, t);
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
    ctx.globalAlpha = 0.35;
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
    ctx.restore();
  }

  for (const a of visible) {
    if (a.id === ROOMBA_ID) {
      drawRoomba(ctx, s, a.x, a.y - 2, t);
      continue;
    }
    const isPlayer = a.id === PLAYER_ID;
    const bot = f.bots.get(a.id);
    if (!isPlayer && !bot) continue;
    const faded = !!bot && f.dim(bot);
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
    drawAvatar(
      ctx,
      s,
      isPlayer ? PLAYER_SPEC : avatarSpec(bot?.name ?? a.id),
      a.x,
      a.y,
      {
        dir: a.dir,
        frame: a.path.length ? (Math.floor(a.stride / 5) % 2) + 1 : 0,
        pose: poseOf(a),
        status: bot?.status ?? "player",
        t: t + ((a.id.length * 97) % 400),
        back: a.spot?.back,
      },
    );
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

  const tags: {
    a: Pick<Actor, "x" | "y">;
    id?: string;
    label: string;
    y: number;
    tone: "plain" | "selected" | "player";
    rank: number;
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
    tags.push({
      a: { x: (st.x + st.w / 2) * 16, y: st.y * 16 + 14 },
      id: st.botId,
      label: selected ? bot.name : shortName(bot.name),
      y: st.y * 16 + 17,
      tone: selected ? "selected" : "plain",
      rank: selected ? 1 : 3,
    });
  }
  const drawn: Box[] = [];
  for (const tag of tags.sort((x, y) => x.rank - y.rank || x.a.y - y.a.y)) {
    const before = drawn.length;
    nameTag(ctx, drawn, tag.label, tag.a.x, tag.y, f, tag.tone, tag.rank <= 2);
    if (drawn.length > before && tag.id && f.plaques.has(tag.id)) {
      plaque(ctx, drawn[drawn.length - 1]!, f);
    }
  }

  // Signs hang on the wall above fixtures and bubbles, so they stay legible.
  drawSigns(ctx, p, world, s, f.font, roomCounts(f));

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
      f.font,
      a.x,
      a.y - (a.place === "desk" ? 40 : 27),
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
    // Live: the newest line and the one before it. Replay: cycle through.
    const index = f.replay.live
      ? lines.length - 1
      : Math.floor(Math.max(0, t - f.replay.startedAt) / REPLAY_STEP_MS) %
        lines.length;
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
        f.font,
        a.x,
        a.y - (a.place === "desk" ? 40 : 27),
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
    const x = near.x;
    const y = near.y - 34;
    p(x - 9, y - 5, 18, 10, "#1d1626");
    p(x - 8, y - 4, 16, 8, "#ffffff");
    ctx.font = `700 ${Math.round(5 * s)}px ${f.font}`;
    ctx.fillStyle = "#1d1626";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("Enter", Math.round(x * s), Math.round(y * s));
    ctx.textAlign = "start";
  }
}
