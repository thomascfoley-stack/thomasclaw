import {
  hashString,
  roomTheme,
  type BotStatus,
  type OfficeBot,
  type Place,
} from "./office-model";

// The office's pixel art, drawn on <canvas> cell by cell: each person is a
// 16x20 grid whose look (skin, hair, shirt, glasses...) is seeded from the
// bot's name, so a bot looks the same on every load. No image assets.

export type ArtBot = Pick<OfficeBot, "id" | "name" | "team" | "status">;
export type Pose = "stand" | "tennis" | "wash" | "yard" | "away";
type Px = (x: number, y: number, w: number, h: number, c: string) => void;

const SKINS = [
  "#f6d3b8",
  "#e8b896",
  "#d2996c",
  "#c4845a",
  "#a86b45",
  "#8d5524",
  "#6b3d28",
  "#f3c2a0",
];
const HAIRS = [
  "#1c1c1c",
  "#3b2416",
  "#6a3b22",
  "#c6a15b",
  "#8d5a3b",
  "#e8e4dc",
  "#7a2e2e",
  "#243044",
  "#4a3728",
];
const SHIRTS = [
  "#2f6fed",
  "#e24b4b",
  "#1f9d6a",
  "#f0b429",
  "#7c4dff",
  "#e07a3d",
  "#148f8f",
  "#c43b6e",
  "#3d4a5c",
  "#4c6e8a",
];
const EYES = ["#1c1c1c", "#1c1c1c", "#243c6b", "#3d2a1f", "#2d4a34"];
const STYLES = ["short", "bun", "long", "buzz", "curly", "side", "bob"];

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shade(hex: string, amt: number): string {
  const n = parseInt(hex.slice(1), 16);
  const c = (v: number) => Math.max(0, Math.min(255, v + amt));
  return (
    "#" +
    [c(n >> 16), c((n >> 8) & 255), c(n & 255)]
      .map((v) => v.toString(16).padStart(2, "0"))
      .join("")
  );
}

type Spec = {
  skin: string;
  hair: string;
  style: string;
  shirt: string;
  eye: string;
  glasses: boolean;
  blush: boolean;
  facial: boolean;
  stripe: boolean;
  headset: boolean;
};

const specCache = new Map<string, Spec>();

function specFor(name: string): Spec {
  const hit = specCache.get(name);
  if (hit) return hit;
  const rand = mulberry32(hashString(name || "bot"));
  const pick = (arr: string[]) =>
    arr[Math.floor(rand() * arr.length)] ?? arr[0]!;
  const spec: Spec = {
    skin: pick(SKINS),
    hair: pick(HAIRS),
    style: pick(STYLES),
    shirt: pick(SHIRTS),
    eye: pick(EYES),
    glasses: rand() > 0.62,
    blush: rand() > 0.55,
    facial: rand() > 0.78,
    stripe: rand() > 0.72,
    headset: rand() > 0.7,
  };
  specCache.set(name, spec);
  return spec;
}

function pen(
  ctx: CanvasRenderingContext2D,
  ox: number,
  oy: number,
  s: number,
): Px {
  return (x, y, w, h, c) => {
    ctx.fillStyle = c;
    ctx.fillRect(
      Math.round(ox + x * s),
      Math.round(oy + y * s),
      Math.round(w * s),
      Math.round(h * s),
    );
  };
}

export function clearCanvas(ctx: CanvasRenderingContext2D) {
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
}

function drawEmptyChair(p: Px) {
  p(4, 17, 8, 1, "rgba(0,0,0,.35)");
  p(4, 2, 8, 1, "#6b5846");
  p(4, 3, 1, 8, "#6b5846");
  p(11, 3, 1, 8, "#6b5846");
  p(5, 3, 6, 8, "#2c241c");
  p(3, 11, 10, 3, "#7d6752");
  p(3, 11, 10, 1, "#96785e");
  p(4, 14, 1, 4, "#3e3228");
  p(11, 14, 1, 4, "#3e3228");
}

function drawSeat(p: Px) {
  p(4, 18, 8, 1, "rgba(0,0,0,.35)");
  p(3, 6, 1, 8, "#4a3e34");
  p(12, 6, 1, 8, "#4a3e34");
  p(3, 13, 10, 3, "#5c4c3e");
  p(3, 13, 10, 1, "#7a6754");
}

function drawBackHair(q: Px, sp: Spec) {
  const h = shade(sp.hair, -15);
  if (sp.style === "long") {
    q(3, 4, 2, 8, h);
    q(11, 4, 2, 8, h);
  } else if (sp.style === "bob") {
    q(3, 4, 2, 5, h);
    q(11, 4, 2, 5, h);
  } else if (sp.style === "curly") {
    q(3, 4, 2, 3, h);
    q(11, 4, 2, 3, h);
  }
}

function drawFrontHair(q: Px, sp: Spec) {
  const h = sp.hair;
  const hi = shade(h, 35);
  if (sp.style === "buzz") {
    q(4, 3, 8, 1, h);
    q(5, 2, 6, 1, shade(h, -20));
    return;
  }
  if (sp.style === "bun") {
    q(4, 2, 8, 2, h);
    q(5, 4, 6, 1, h);
    q(10, 0, 3, 2, h);
    q(11, 0, 1, 1, hi);
    return;
  }
  if (sp.style === "long" || sp.style === "bob") {
    q(4, 1, 8, 3, h);
    q(5, 4, 6, 1, h);
    q(6, 1, 2, 1, hi);
    return;
  }
  if (sp.style === "curly") {
    q(3, 1, 3, 2, h);
    q(7, 0, 3, 2, h);
    q(11, 1, 2, 2, h);
    q(4, 3, 8, 2, h);
    return;
  }
  if (sp.style === "side") {
    q(3, 1, 9, 2, h);
    q(3, 3, 4, 2, h);
    q(10, 3, 3, 1, h);
    q(5, 1, 2, 1, hi);
    return;
  }
  q(4, 1, 8, 2, h);
  q(3, 2, 10, 2, h);
  q(5, 4, 6, 1, h);
  q(6, 1, 2, 1, hi);
}

function drawTorso(q: Px, sp: Spec, accent: string) {
  q(4, 10, 8, 5, sp.shirt);
  q(4, 10, 8, 1, shade(sp.shirt, 16));
  q(5, 11, 6, 1, shade(sp.shirt, -22));
  if (sp.stripe) q(4, 13, 8, 1, shade(sp.shirt, 28));
  q(7, 11, 1, 2, "#f6f1e7");
  q(6, 13, 3, 1, "#221c16");
  q(7, 13, 1, 1, accent);
}

function drawFace(
  ctx: CanvasRenderingContext2D,
  q: Px,
  sp: Spec,
  st: BotStatus,
  t: number,
  pose: Pose,
) {
  const skin = sp.skin;
  q(4, 4, 8, 5, skin);
  q(3, 6, 1, 2, shade(skin, -8));
  q(12, 6, 1, 2, shade(skin, -8));
  q(7, 9, 2, 1, shade(skin, -12));
  const blink = Math.floor(t / 160) % 22 === 0;
  const relaxed = st === "idle" && (pose === "stand" || pose === "yard");
  if (relaxed) {
    q(5, 6, 2, 1, shade(skin, -40));
    q(9, 6, 2, 1, shade(skin, -40));
  } else if (blink) {
    q(5, 6, 2, 1, shade(skin, -35));
    q(9, 6, 2, 1, shade(skin, -35));
  } else {
    q(5, 6, 2, 1, sp.eye);
    q(9, 6, 2, 1, sp.eye);
    q(6, 6, 1, 1, "#f4f6f8");
    q(10, 6, 1, 1, "#f4f6f8");
  }
  if (st === "blocked" && pose === "stand") {
    q(5, 5, 2, 1, shade(skin, -45));
    q(9, 5, 2, 1, shade(skin, -45));
  }
  q(7, 7, 1, 1, shade(skin, -18));
  if (relaxed) q(6, 8, 4, 1, "#d9897c");
  else q(7, 8, 2, 1, "#c47b70");
  if (sp.facial) q(6, 8, 4, 1, shade(sp.hair, -10));
  if (sp.blush && st !== "blocked") {
    ctx.globalAlpha = 0.45;
    q(4, 7, 1, 1, "#e07070");
    q(11, 7, 1, 1, "#e07070");
    ctx.globalAlpha = 1;
  }
}

function drawGlasses(q: Px) {
  const f = "#d5dbe3";
  q(4, 5, 4, 1, f);
  q(4, 7, 4, 1, f);
  q(4, 6, 1, 1, f);
  q(7, 6, 1, 1, f);
  q(8, 5, 4, 1, f);
  q(8, 7, 4, 1, f);
  q(8, 6, 1, 1, f);
  q(11, 6, 1, 1, f);
}

function drawHeadset(q: Px) {
  q(3, 5, 1, 3, "#222");
  q(12, 5, 1, 3, "#222");
  q(3, 4, 10, 1, "#222");
}

function drawRacket(q: Px) {
  q(13, 8, 1, 6, "#c2a06a");
  q(12, 3, 3, 5, "#f7f4ee");
  q(13, 4, 1, 3, "#243028");
}

function drawArms(q: Px, sp: Spec, st: BotStatus, t: number, pose: Pose) {
  const skin = sp.skin;
  const sleeve = shade(sp.shirt, -18);
  const frame = Math.floor(t / 140) % 2;
  if (pose === "tennis") {
    const swing = Math.floor(t / 400) % 2;
    q(3, 11, 2, 3, sleeve);
    q(3, 14, 2, 1, skin);
    q(11, 8 + swing, 2, 3, sleeve);
    q(12, 7 + swing, 2, 2, skin);
    return;
  }
  if (pose === "wash") {
    q(4, 12, 2, 2, sleeve);
    q(10, 12, 2, 2, sleeve);
    q(5, 14, 2, 1, skin);
    q(9, 14 - frame, 2, 1, skin);
    return;
  }
  if (st === "blocked" && pose === "stand") {
    q(2, 5, 2, 2, skin);
    q(12, 5, 2, 2, skin);
    q(3, 7, 2, 3, sleeve);
    q(11, 7, 2, 3, sleeve);
    return;
  }
  if (st === "waiting" && pose === "stand") {
    const wave = Math.floor(t / 250) % 2;
    q(3, 11, 2, 3, sleeve);
    q(3, 14, 2, 1, skin);
    q(12, 2, 2, 5, sleeve);
    q(12 + wave, 0, 2, 2, skin);
    return;
  }
  if (st === "idle" && pose === "stand") {
    q(3, 11, 2, 3, sleeve);
    q(3, 14, 2, 1, skin);
    q(11, 6, 2, 3, sleeve);
    q(11, 4, 2, 2, skin);
    return;
  }
  q(3, 11, 2, 3, sleeve);
  q(11, 11, 2, 3, sleeve);
  if (st === "working" && pose === "stand") {
    q(2, 14 - frame, 2, 1, skin);
    q(12, 13 + frame, 2, 1, skin);
  } else {
    q(3, 14, 2, 1, skin);
    q(11, 14, 2, 1, skin);
  }
}

export function drawPerson(
  ctx: CanvasRenderingContext2D,
  bot: ArtBot,
  t: number,
  pose: Pose,
  ox: number,
  oy: number,
  s: number,
  seat = true,
) {
  const p = pen(ctx, ox, oy, s);
  if (pose === "away") {
    drawEmptyChair(p);
    return;
  }
  const sp = specFor(bot.name || bot.id);
  const st = bot.status;
  const yOff = st === "idle" && pose === "stand" ? -1 : 0;
  const q: Px = (x, y, w, h, c) => p(x, y + yOff, w, h, c);
  if (seat) drawSeat(p);
  drawBackHair(q, sp);
  drawTorso(q, sp, roomTheme(bot.team).accent);
  drawFace(ctx, q, sp, st, t, pose);
  drawFrontHair(q, sp);
  drawArms(q, sp, st, t, pose);
  if (sp.glasses) drawGlasses(q);
  if (sp.headset) drawHeadset(q);
  if (pose === "tennis") drawRacket(q);
}

export function drawSleeper(
  ctx: CanvasRenderingContext2D,
  bot: ArtBot,
  t: number,
  ox: number,
  oy: number,
  s: number,
) {
  const p = pen(ctx, ox, oy, s);
  const sp = specFor(bot.name || bot.id);
  const breathe = Math.sin(t / 450) > 0 ? 0 : 1;
  p(1, 4, 10, 8, "#f3eadb");
  p(2, 5, 8, 6, "#e4d5c0");
  p(4, 5, 8, 7, sp.skin);
  p(4, 4, 8, 3, sp.hair);
  p(3, 6, 2, 4, sp.hair);
  p(6, 8, 2, 1, shade(sp.skin, -45));
  p(9, 8, 2, 1, shade(sp.skin, -45));
  p(12, 6, 18, 6 + breathe, sp.shirt);
  p(12, 6, 18, 2, shade(sp.shirt, 22));
  p(12, 10 + breathe, 18, 2, shade(sp.shirt, -25));
}

function glyphQ(p: Px, x: number, y: number, c: string) {
  p(x, y, 3, 1, c);
  p(x + 2, y + 1, 1, 1, c);
  p(x + 1, y + 2, 2, 1, c);
  p(x + 1, y + 4, 1, 1, c);
}

// Desk scene: 32x28 cells at 3px (96x84).
export function drawDesk(
  ctx: CanvasRenderingContext2D,
  t: number,
  bot: ArtBot,
  place: Place | "walk",
) {
  clearCanvas(ctx);
  const s = 3;
  const p = pen(ctx, 0, 0, s);
  const st = bot.status;
  const away = place !== "desk";
  const empty = st === "offline" || st === "unknown";
  const seed = hashString(bot.id) % 7;
  p(10, 25, 22, 3, "rgba(0,0,0,.18)");
  p(1, 6, 13, 11, "#1b1f27");
  p(1, 6, 13, 1, "#2c323e");
  let screen = "#0b0d10";
  if (!away && st === "working")
    screen = Math.sin(t / 380) > 0 ? "#06281d" : "#083325";
  else if (!away && st === "waiting") screen = "#14233d";
  else if (!away && st === "blocked")
    screen = Math.floor(t / 300) % 2 ? "#3a1010" : "#4a1414";
  else if (st === "idle" || away) screen = "#141a22";
  p(2, 7, 11, 9, screen);
  if (!away && st === "working") {
    const f = Math.floor(t / 220);
    const w1 = 3 + ((f + seed) % 6);
    const w2 = 2 + ((f * 3 + seed) % 7);
    const w3 = 1 + ((f * 5 + seed) % 5);
    p(3, 8, Math.min(9, w1), 1, "#7dffc3");
    p(3, 10, Math.min(9, w2), 1, "#7dffc3");
    p(3, 12, Math.min(9, w3), 1, "#7dffc3");
    if (Math.floor(t / 500) % 2) p(3 + Math.min(9, w3), 12, 1, 2, "#e9fff5");
  } else if (!away && st === "waiting") {
    if (Math.floor(t / 600) % 2) glyphQ(p, 6, 9, "#8ebfff");
    p(3, 14, 9, 1, "#2a3f66");
  } else if (!away && st === "blocked") {
    const r = "#ff6d6d";
    p(5, 9, 1, 1, r);
    p(6, 10, 1, 1, r);
    p(7, 11, 1, 1, r);
    p(8, 12, 1, 1, r);
    p(9, 13, 1, 1, r);
    p(9, 9, 1, 1, r);
    p(8, 10, 1, 1, r);
    p(6, 12, 1, 1, r);
    p(5, 13, 1, 1, r);
  } else if (st === "idle" || away) {
    const u = (t / 2600 + seed / 7) % 1;
    const tri = u < 0.5 ? u * 2 : 2 - u * 2;
    p(
      3 + Math.round(tri * 8),
      8 + Math.round(((t / 1900 + seed) % 1) * 6),
      1,
      1,
      "#e2b15a",
    );
  }
  p(6, 17, 3, 3, "#3a3f4a");
  p(4, 19, 7, 1, "#4a505c");
  const led =
    st === "working"
      ? "#5ee0a0"
      : st === "waiting"
        ? "#8ebfff"
        : st === "blocked"
          ? "#ff6d6d"
          : st === "idle"
            ? "#e2b15a"
            : "#3a3a3a";
  p(12, 15, 1, 1, away ? "#3a3a3a" : led);
  if (empty || away) drawPerson(ctx, bot, t, "away", 14 * s, 4 * s, s);
  else drawPerson(ctx, bot, t, "stand", 14 * s, 5 * s, s);
  p(0, 20, 32, 1, "#a5825c");
  p(0, 21, 32, 2, "#8a6a4a");
  p(0, 23, 32, 3, "#6e523a");
  p(1, 26, 2, 2, "#4c3826");
  p(29, 26, 2, 2, "#4c3826");
  p(16, 20, 10, 1, "#c9ccd2");
  p(17, 20, 1, 1, "#9aa0aa");
  p(20, 20, 1, 1, "#9aa0aa");
  p(23, 20, 1, 1, "#9aa0aa");
  if (st === "idle" && !away) {
    p(27, 17, 3, 3, "#e8e2d6");
    p(30, 18, 1, 1, "#e8e2d6");
    p(27, 17, 3, 1, "#6a3b22");
    const sf = Math.floor(t / 400) % 3;
    ctx.globalAlpha = 0.55;
    p(28, 15 - sf, 1, 1, "#ffffff");
    p(29, 13 - sf, 1, 1, "#ffffff");
    ctx.globalAlpha = 1;
  }
  if (!away && st === "waiting") {
    const up = Math.floor(t / 450) % 2;
    p(27, 0 + up, 5, 6, "#8ebfff");
    p(28, 6 + up, 3, 1, "#8ebfff");
    p(29, 1 + up, 1, 3, "#0d1a30");
    p(29, 5 + up, 1, 1, "#0d1a30");
  }
  if (!away && st === "blocked" && Math.floor(t / 400) % 3 !== 0) {
    const r = "#ff5c5c";
    p(28, 0, 1, 1, r);
    p(27, 1, 3, 1, r);
    p(26, 2, 5, 1, r);
    p(25, 3, 7, 1, r);
    p(24, 4, 9, 1, r);
    p(28, 1, 1, 2, "#2a0d0d");
    p(28, 4, 1, 1, "#2a0d0d");
  }
}

export function drawBed(
  ctx: CanvasRenderingContext2D,
  t: number,
  bot: ArtBot | null,
) {
  clearCanvas(ctx);
  const s = 3;
  const p = pen(ctx, 0, 0, s);
  p(1, 6, 2, 16, "#5a4636");
  p(37, 12, 2, 10, "#5a4636");
  p(2, 14, 36, 6, "#4a3a2c");
  p(2, 12, 36, 3, "#e9e1d2");
  p(3, 9, 9, 4, "#f6f1e7");
  p(3, 9, 9, 1, "#ffffff");
  p(4, 22, 3, 1, "#c96b5c");
  p(9, 22, 3, 1, "#c96b5c");
  if (bot) {
    drawSleeper(ctx, bot, t, 1 * s, 3 * s, s);
    p(12, 13, 25, 3, shade(specFor(bot.name || bot.id).shirt, -35));
    ctx.font = "bold 10px monospace";
    ctx.fillStyle = "#c3b1ff";
    for (let i = 0; i < 3; i++) {
      const u = (t / 2400 + i / 3) % 1;
      ctx.globalAlpha = 1 - u;
      ctx.fillText(i === 2 ? "Z" : "z", 36 + i * 9 + u * 8, 30 - u * 26);
    }
    ctx.globalAlpha = 1;
  } else {
    p(13, 11, 24, 4, "#6c7fa6");
    p(13, 11, 24, 1, "#8396bd");
  }
  p(30, 2, 6, 4, "#7a5a3a");
  p(31, 2, 4, 1, "#e8e2d6");
}

export function drawBath(
  ctx: CanvasRenderingContext2D,
  t: number,
  bot: ArtBot | null,
) {
  clearCanvas(ctx);
  const p = pen(ctx, 0, 0, 3);
  p(0, 0, 80, 32, "#2b3a44");
  for (let x = 0; x < 80; x += 6) p(x, 0, 1, 32, "#31424d");
  for (let y = 0; y < 32; y += 6) p(0, y, 80, 1, "#31424d");
  p(0, 32, 80, 12, "#3c4a52");
  for (let x = 0; x < 80; x += 8)
    for (let y = 32; y < 44; y += 4)
      if ((x / 8 + y / 4) % 2 === 0) p(x, y, 4, 4, "#45545d");
  p(2, 4, 22, 36, "#6d7f8c");
  p(4, 6, 18, 34, "#93abb9");
  p(19, 22, 2, 2, "#d8dde2");
  p(8, 9, 10, 4, "#5ee0a0");
  p(35, 2, 18, 12, "#c9b48a");
  p(36, 3, 16, 10, "#9fc3d6");
  p(38, 4, 2, 6, "#d6ecf5");
  if (bot) drawPerson(ctx, bot, t, "wash", 36 * 3, 12 * 3, 3, false);
  p(33, 26, 22, 3, "#f1f3f5");
  p(34, 29, 20, 2, "#d5dbe1");
  p(42, 30, 4, 6, "#c8ced4");
  p(43, 23, 2, 3, "#aab3bb");
  p(42, 23, 4, 1, "#aab3bb");
  const d = (t / 900) % 1;
  if (d < 0.6) p(43.5, 26 + d * 6, 1, 1, "#8ec9ff");
  p(58, 9, 1, 2, "#aab3bb");
  p(57, 10, 8, 12, "#e07a3d");
  p(57, 19, 8, 1, "#f3a273");
  p(70, 34, 8, 7, "#7a5236");
  p(71, 26, 2, 8, "#2f7d4a");
  p(74, 24, 2, 10, "#3a9a5c");
  p(72, 28, 5, 3, "#2f7d4a");
}

export function drawYard(
  ctx: CanvasRenderingContext2D,
  t: number,
  bench: ArtBot | null,
  left: ArtBot | null,
  right: ArtBot | null,
) {
  clearCanvas(ctx);
  const p = pen(ctx, 0, 0, 3);
  p(0, 0, 160, 8, "#101a30");
  p(0, 8, 160, 8, "#14203a");
  p(0, 16, 160, 6, "#1a2a48");
  p(146, 3, 6, 6, "#f3eadb");
  p(145, 4, 1, 4, "#f3eadb");
  p(152, 4, 1, 4, "#f3eadb");
  p(148, 4, 2, 2, "#d8cfbf");
  const cols = ["#ffd36b", "#ff8f8f", "#8ebfff", "#5ee0a0"];
  for (let i = 0; i < 18; i++) {
    const x = 4 + i * 7;
    const y = 5 + Math.round(Math.sin((i / 2.86) * Math.PI) * 2);
    const on = (Math.floor(t / 600) + i) % 4 !== 0;
    p(x, y, 1, 1, on ? (cols[i % 4] ?? "#ffd36b") : "#3a3a3a");
  }
  p(0, 22, 160, 48, "#2f5a34");
  for (let x = 0; x < 160; x += 10) p(x, 22, 5, 48, "#33603a");
  for (let x = 0; x < 160; x += 4) {
    p(x, 16, 2, 8, "#8a7258");
    p(x, 15, 2, 1, "#a68a6a");
  }
  p(0, 18, 160, 1, "#6b5846");
  p(0, 22, 160, 1, "#6b5846");
  p(10, 30, 4, 16, "#5a3e2a");
  p(3, 16, 18, 10, "#2c6b3a");
  p(5, 12, 14, 6, "#357d44");
  p(1, 22, 22, 8, "#2c6b3a");
  p(7, 14, 4, 2, "#4a9a58");
  p(26, 40, 22, 2, "#8a6a4a");
  if (bench) drawPerson(ctx, bench, t, "yard", 29 * 3, 30 * 3, 3, false);
  p(26, 46, 22, 2, "#9b7a54");
  p(26, 48, 22, 1, "#6e5238");
  p(27, 49, 2, 5, "#4c3826");
  p(45, 49, 2, 5, "#4c3826");
  p(49, 44, 2, 5, "#7fc8e8");
  p(49, 43, 2, 1, "#2f6fed");
  p(56, 28, 100, 38, "#3a6ea5");
  p(56, 28, 100, 1, "#f2f2f2");
  p(56, 65, 100, 1, "#f2f2f2");
  p(56, 28, 1, 38, "#f2f2f2");
  p(155, 28, 1, 38, "#f2f2f2");
  p(56, 33, 100, 1, "#dfe6ee");
  p(56, 60, 100, 1, "#dfe6ee");
  p(76, 33, 1, 28, "#dfe6ee");
  p(135, 33, 1, 28, "#dfe6ee");
  p(76, 46, 60, 1, "#dfe6ee");
  if (left) drawPerson(ctx, left, t, "tennis", 62 * 3, 34 * 3, 3, false);
  if (right) {
    ctx.save();
    ctx.translate((134 + 16) * 3, 0);
    ctx.scale(-1, 1);
    drawPerson(ctx, right, t + 200, "tennis", 0, 34 * 3, 3, false);
    ctx.restore();
  }
  p(105, 26, 1, 42, "#d8dde2");
  p(104, 26, 3, 1, "#f2f2f2");
  for (let y = 28; y < 66; y += 3) p(106, y, 1, 1, "#c8ced4");
  p(149, 58, 6, 5, "#c8a86a");
  p(150, 57, 1, 1, "#e7f25a");
  p(152, 57, 1, 1, "#e7f25a");
  p(151, 56, 1, 1, "#e7f25a");
  if (left && right) {
    const u = (t / 1700) % 1;
    const tri = u < 0.5 ? u * 2 : 2 - u * 2;
    const bx = 78 + tri * 54;
    const hop = Math.abs(Math.sin(tri * Math.PI));
    p(bx, 52, 2, 1, "rgba(0,0,0,.35)");
    p(bx, 40 - hop * 12, 2, 2, "#e7f25a");
  }
  ctx.font = "bold 12px monospace";
  ctx.fillStyle = "rgba(255,255,255,.75)";
  ctx.fillText("TENNIS", 59 * 3, 31.5 * 3 + 2);
}

export function drawLobby(ctx: CanvasRenderingContext2D, t: number) {
  clearCanvas(ctx);
  const p = pen(ctx, 0, 0, 3);
  p(1, 2, 6, 3, "#a8d8f0");
  p(1, 5, 6, 1, "#7fb6d4");
  p(1, 6, 6, 8, "#d5dbe1");
  p(2, 8, 1, 1, "#2f6fed");
  p(5, 8, 1, 1, "#e24b4b");
  const b = Math.floor(t / 500) % 3;
  p(3, 4 - (b % 2), 1, 1, "#e9f7ff");
  p(12, 9, 6, 5, "#7a5236");
  p(13, 3, 2, 6, "#2f7d4a");
  p(15, 2, 2, 7, "#3a9a5c");
  p(11, 5, 3, 2, "#2f7d4a");
  p(16, 5, 3, 2, "#3a9a5c");
}

export function drawWindow(ctx: CanvasRenderingContext2D, t: number) {
  clearCanvas(ctx);
  const p = pen(ctx, 0, 0, 3);
  p(0, 0, 16, 10, "#5a4636");
  p(1, 1, 14, 8, "#0f1830");
  p(11, 2, 2, 2, "#f3eadb");
  if (Math.floor(t / 900) % 2) p(4, 3, 1, 1, "#ffffff");
  p(9, 6, 1, 1, "#c8d4ff");
  p(7, 0, 1, 10, "#5a4636");
}

export function drawLive(ctx: CanvasRenderingContext2D, t: number) {
  clearCanvas(ctx);
  ctx.globalAlpha = 0.5 + 0.5 * Math.abs(Math.sin(t / 600));
  ctx.fillStyle = "#ff6d6d";
  ctx.beginPath();
  ctx.arc(5, 5, 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;
}

export function drawPortrait(
  ctx: CanvasRenderingContext2D,
  t: number,
  bot: ArtBot,
  place: Place | "walk",
) {
  clearCanvas(ctx);
  if (place === "nap") drawSleeper(ctx, bot, t, 0, 36, 3);
  else if (bot.status === "offline" || bot.status === "unknown")
    drawPerson(ctx, bot, t, "away", 0, 0, 6);
  else
    drawPerson(
      ctx,
      bot,
      t,
      place === "court-left" || place === "court-right"
        ? "tennis"
        : place === "bath"
          ? "wash"
          : place === "desk"
            ? "stand"
            : "yard",
      0,
      0,
      6,
    );
}

export function drawWalker(
  ctx: CanvasRenderingContext2D,
  t: number,
  bot: ArtBot,
) {
  clearCanvas(ctx);
  const bob = Math.abs(Math.sin(t / 110)) > 0.5 ? 0 : 3;
  drawPerson(ctx, bot, t, "yard", 0, 3 + bob, 3, false);
}
