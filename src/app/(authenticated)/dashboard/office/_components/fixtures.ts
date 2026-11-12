import { drawSprite, loadAtlas } from "./atlas";
import type { OfficeBot } from "./office-model";
import { penFor, type Pen } from "./world-tiles";

// The office's fixtures: a pair of file cabinets for every scheduled task
// and a pair of server racks for every connected source, lit by the bot's
// status. Drawn standing on the tile whose top-left is (x, y), by the map
// and by the detail panel's portrait.

const LED: Record<OfficeBot["status"], string> = {
  working: "#5ee0a0",
  idle: "#e2b15a",
  waiting: "#8ebfff",
  blocked: "#ff6d6d",
  offline: "#3d3248",
  unknown: "#c3b1ff",
};

const INK = "#1c1727";

function statusLamp(p: Pen, x: number, y: number, color: string, lit: boolean) {
  p(x - 1, y - 1, 6, 5, INK);
  p(x, y, 4, 3, lit ? color : "#3d3248");
  if (lit) p(x, y, 2, 1, "rgba(255,255,255,.55)");
}

// Running = a drawer open with papers showing; paused = dimmed with a
// padlock; auto-paused (blocked) = the lamp blinking red.
export function drawCabinet(
  ctx: CanvasRenderingContext2D,
  s: number,
  p: Pen,
  x: number,
  y: number,
  bot: OfficeBot | undefined,
  t: number,
) {
  const status = bot?.status ?? "unknown";
  const off = status === "offline";
  const open = status === "working" && Math.floor(t / 900) % 2 === 0;
  drawSprite(ctx, s, "task-cabinet", x, y, {
    frame: open ? "open" : "default",
  });
  drawSprite(ctx, s, "task-cabinet", x + 16, y, {
    frame: status === "working" && !open ? "open" : "default",
  });
  if (off) {
    p(x + 1, y - 12, 30, 27, "rgba(28,23,39,.45)");
    p(x + 12, y - 1, 8, 7, INK);
    p(x + 13, y, 6, 5, "#f4c455");
    p(x + 13, y - 4, 6, 4, INK);
    p(x + 14, y - 3, 4, 3, "#8f95a3");
    p(x + 15, y - 2, 2, 2, INK);
    p(x + 15, y + 2, 2, 2, INK);
    return;
  }
  const lit = status !== "blocked" || Math.floor(t / 400) % 2 === 0;
  statusLamp(p, x + 14, y - 15, LED[status], lit);
}

// LED rows chase quickly while a sync runs, blink red when it failed, and
// go dark when the source is paused or disconnected.
export function drawRack(
  ctx: CanvasRenderingContext2D,
  s: number,
  p: Pen,
  x: number,
  y: number,
  bot: OfficeBot | undefined,
  t: number,
) {
  const status = bot?.status ?? "unknown";
  const off = status === "offline";
  const led = LED[status];
  const step = Math.floor(t / (status === "working" ? 90 : 700));
  for (let unit = 0; unit < 2; unit++) {
    const rx = x + unit * 16;
    drawSprite(ctx, s, "server-rack", rx, y);
    for (let r = 0; r < 5; r++) {
      for (let i = 0; i < 3; i++) {
        const on = off
          ? false
          : status === "working"
            ? (step + i + r + unit) % 5 < 2
            : status === "blocked"
              ? Math.floor(t / 400) % 2 === 0
              : (step + i * 3 + r + unit) % 7 !== 0;
        p(rx + 4 + i * 2, y - 8 + r * 5, 1, 1, on ? led : "#2c2636");
      }
    }
  }
  if (off) p(x + 1, y - 12, 30, 27, "rgba(28,23,39,.4)");
}

export function drawFixturePortrait(
  ctx: CanvasRenderingContext2D,
  kind: "cabinet" | "rack",
  bot: OfficeBot,
  t: number,
) {
  void loadAtlas();
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.imageSmoothingEnabled = false;
  const s = ctx.canvas.width / 40;
  const p = penFor(ctx, s);
  if (kind === "cabinet") drawCabinet(ctx, s, p, 4, 22, bot, t);
  else drawRack(ctx, s, p, 4, 22, bot, t);
}
