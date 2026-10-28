import type { OfficeBot } from "./office-model";
import { penFor, type Pen } from "./world-tiles";

// The office's fixtures: a file cabinet for every scheduled task and a data
// rack for every Assistant source, lit by the bot's status. Drawn in world
// pixels (32 wide, 29 tall from the given top-left), by the map and by the
// detail panel's portrait.

export const FIXTURE_W = 32;
export const FIXTURE_H = 29;

const LED: Record<OfficeBot["status"], string> = {
  working: "#5ee0a0",
  idle: "#e2b15a",
  waiting: "#8ebfff",
  blocked: "#ff6d6d",
  offline: "#3a3a44",
  unknown: "#c3b1ff",
};

// Running = top drawer open with papers moving; paused = dark with a lock;
// auto-paused (blocked) = red light blinking.
export function drawCabinet(
  p: Pen,
  x: number,
  y: number,
  bot: OfficeBot | undefined,
  t: number,
) {
  const status = bot?.status ?? "unknown";
  const off = status === "offline";
  const body = off ? "#5a5f6e" : "#8c94a8";
  const face = off ? "#6a7083" : "#a6aec2";
  const edge = off ? "#464a57" : "#6e768a";
  p(x + 1, y + 28, 30, 2, "rgba(20,12,30,.28)");
  p(x, y, 32, 29, "#1d1626");
  p(x + 1, y + 1, 30, 27, body);
  p(x + 1, y + 1, 30, 1, "#c9d0de");
  const running = status === "working";
  const pulse = Math.floor(t / 180) % 4;
  for (let d = 0; d < 3; d++) {
    const dy = y + 3 + d * 8;
    const open = running && d === 0;
    const out = open ? 3 + (pulse % 2) : 0;
    if (open) {
      p(x + 2, dy, 28, 7, "#2b2635");
      p(x + 3, dy + 1, 26, 5, "#3a3447");
      for (let i = 0; i < 4; i++) {
        p(x + 5 + i * 6, dy + 1 - ((pulse + i) % 2), 4, 4, "#f4f1ea");
        p(x + 6 + i * 6, dy + 2 - ((pulse + i) % 2), 2, 1, "#9aa3b5");
      }
    }
    p(x + 2, dy + out, 28, 7, face);
    p(x + 2, dy + out, 28, 1, "#d7dce8");
    p(x + 2, dy + 6 + out, 28, 1, edge);
    p(x + 13, dy + 3 + out, 6, 1, "#3b3252");
    p(x + 4, dy + 2 + out, 8, 3, "#f4f1ea");
  }
  const led = LED[status];
  const lit = status !== "blocked" || Math.floor(t / 400) % 2 === 0;
  p(x + 26, y + 2, 4, 3, "#1d1626");
  p(x + 27, y + 3, 2, 1, lit ? led : "#3a3a44");
  if (off) {
    p(x + 13, y + 20, 6, 5, "#e2b15a");
    p(x + 14, y + 18, 4, 2, "#1d1626");
    p(x + 15, y + 22, 2, 2, "#1d1626");
  }
}

// LED rows chase quickly while a sync runs, blink red when it failed, and
// go dark when the source is paused or disconnected.
export function drawRack(
  p: Pen,
  x: number,
  y: number,
  bot: OfficeBot | undefined,
  t: number,
) {
  const status = bot?.status ?? "unknown";
  const off = status === "offline";
  p(x + 1, y + 28, 30, 2, "rgba(20,12,30,.28)");
  p(x, y, 32, 29, "#1d1626");
  p(x + 1, y + 1, 30, 27, off ? "#2a2a36" : "#30323f");
  p(x + 1, y + 1, 30, 1, "#4a4d5e");
  const led = LED[status];
  const step = Math.floor(t / (status === "working" ? 90 : 700));
  for (let r = 0; r < 4; r++) {
    const ry = y + 3 + r * 6;
    p(x + 3, ry, 26, 5, off ? "#20202a" : "#1b1c25");
    p(x + 3, ry + 4, 26, 1, "#0f1016");
    p(x + 20, ry + 1, 7, 3, off ? "#2a2a36" : "#3f4253");
    for (let i = 0; i < 5; i++) {
      const on = off
        ? false
        : status === "working"
          ? (step + i + r) % 5 < 2
          : status === "blocked"
            ? Math.floor(t / 400) % 2 === 0
            : (step + i * 3 + r) % 7 !== 0;
      p(x + 5 + i * 3, ry + 2, 2, 1, on ? led : "#2a2b36");
    }
  }
  p(x + 12, y + 2, 8, 1, "#5c6072");
}

export function drawFixturePortrait(
  ctx: CanvasRenderingContext2D,
  kind: "cabinet" | "rack",
  bot: OfficeBot,
  t: number,
) {
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  const s = ctx.canvas.width / 40;
  const p = penFor(ctx, s);
  if (kind === "cabinet") drawCabinet(p, 4, 8, bot, t);
  else drawRack(p, 4, 8, bot, t);
}
