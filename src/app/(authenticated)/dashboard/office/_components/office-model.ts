import type { RouterOutputs } from "~/clients/trpc";
import dayjs from "~/lib/dayjs";

export type OfficeData = RouterOutputs["office"]["getOffice"];
export type OfficeBot = OfficeData["bots"][number];
export type BotStatus = OfficeBot["status"];
export type Place =
  | "desk"
  | "nap"
  | "bath"
  | "yard"
  | "court-left"
  | "court-right";

export const NAP_AFTER_MIN = 70;
export const BREAK_MS = 28_000;
export const WALK_MS = 3_200;
export const FEED_STALE_MS = 90 * 60 * 1000;
export const REFRESH_MS = 15_000;

export const STATUS_ORDER: BotStatus[] = [
  "working",
  "idle",
  "waiting",
  "blocked",
  "offline",
  "unknown",
];

export const STATUS_LONG: Record<BotStatus, string> = {
  working: "Working",
  idle: "Idle",
  waiting: "Waiting on you",
  blocked: "Blocked",
  offline: "Offline",
  unknown: "Unknown",
};

export const STATUS_SHORT: Record<BotStatus, string> = {
  working: "Working",
  idle: "Idle",
  waiting: "Waiting",
  blocked: "Blocked",
  offline: "Offline",
  unknown: "Unknown",
};

// The office's LED palette: the same colors the pixel desks light up with.
export const STATUS_LED: Record<BotStatus, string> = {
  working: "#5ee0a0",
  idle: "#e2b15a",
  waiting: "#8ebfff",
  blocked: "#ff6d6d",
  offline: "#8a847a",
  unknown: "#c3b1ff",
};

export const WHERE: Record<Place | "walk", string> = {
  desk: "At their desk",
  nap: "Nap room, sleeping",
  bath: "Bathroom, short break",
  yard: "Backyard, short break",
  "court-left": "Backyard tennis court",
  "court-right": "Backyard tennis court",
  walk: "Walking between rooms",
};

export const SHORT_PLACE: Record<Place | "walk", string> = {
  desk: "",
  nap: "Napping",
  bath: "Bathroom",
  yard: "Backyard",
  "court-left": "Court",
  "court-right": "Court",
  walk: "Walking",
};

export function msOf(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const d = dayjs(iso);
  return d.isValid() ? d.valueOf() : null;
}

export function stamp(iso: string | null | undefined): string {
  const ms = msOf(iso);
  return ms === null ? "unknown" : dayjs(ms).format("MMM D, h:mm A");
}

export function shortTime(iso: string | null, nowMs: number): string {
  const ms = msOf(iso);
  if (ms === null) return "";
  return dayjs(ms).isSame(dayjs(nowMs), "day")
    ? dayjs(ms).format("h:mm A")
    : dayjs(ms).format("MMM D, h:mm A");
}

export function relative(iso: string | null | undefined, nowMs: number) {
  const ms = msOf(iso);
  if (ms === null || ms > nowMs + 60_000) return "";
  return dayjs(ms).from(dayjs(nowMs));
}

export function byNewest<T>(get: (x: T) => string | null) {
  return (a: T, b: T) => {
    const ta = msOf(get(a));
    const tb = msOf(get(b));
    if (ta === null && tb === null) return 0;
    if (ta === null) return 1;
    if (tb === null) return -1;
    return tb - ta;
  };
}

export function isActiveToday(bot: OfficeBot, nowMs: number): boolean {
  const today = (iso: string | null) =>
    msOf(iso) !== null && dayjs(iso).isSame(dayjs(nowMs), "day");
  return (
    bot.status === "working" ||
    today(bot.lastActiveAt) ||
    bot.recentActivity.some((a) => today(a.at))
  );
}

// Idle bots drift around the floor: idle 70 minutes or more naps, the two
// longest-idle bots under that play tennis, and every BREAK_MS beat the next
// remaining idle bot steps out to the bathroom or the backyard bench.
export function computePlacement(
  bots: OfficeBot[],
  nowMs: number,
  beat: number,
): Map<string, Place> {
  const map = new Map<string, Place>();
  const idle: { bot: OfficeBot; mins: number }[] = [];
  for (const bot of bots) {
    if (bot.status !== "idle") {
      map.set(bot.id, "desk");
      continue;
    }
    const ms = msOf(bot.lastActiveAt);
    idle.push({
      bot,
      mins: ms === null ? 0 : Math.max(0, (nowMs - ms) / 60000),
    });
  }
  for (const x of idle) if (x.mins >= NAP_AFTER_MIN) map.set(x.bot.id, "nap");
  const rest = idle
    .filter((x) => x.mins < NAP_AFTER_MIN)
    .sort((a, b) => b.mins - a.mins || a.bot.name.localeCompare(b.bot.name));
  const tennis = rest.length >= 2 ? 2 : 0;
  rest
    .slice(0, tennis)
    .forEach((x, i) =>
      map.set(x.bot.id, i === 0 ? "court-left" : "court-right"),
    );
  const movers = rest.slice(tennis);
  for (const x of movers) map.set(x.bot.id, "desk");
  if (movers.length) {
    const slot = beat % (movers.length * 2);
    const who = movers[Math.floor(slot / 2)];
    if (who) map.set(who.bot.id, slot % 2 === 0 ? "bath" : "yard");
  }
  return map;
}

export type RoomTheme = {
  accent: string;
  floor: string;
  wall: string;
  rug: string;
};

const FIXED_THEMES: [RegExp, RoomTheme][] = [
  [
    /^chats$/i,
    { accent: "#8ebfff", floor: "#18202e", wall: "#10161f", rug: "#243247" },
  ],
  [
    /^scheduled tasks$/i,
    { accent: "#5ee0a0", floor: "#162420", wall: "#0f1915", rug: "#21392f" },
  ],
  [
    /^assistant$/i,
    { accent: "#c3b1ff", floor: "#221c2c", wall: "#16121c", rug: "#322844" },
  ],
  [
    /^radar$/i,
    { accent: "#ff8f6b", floor: "#2a1c18", wall: "#1a120f", rug: "#3d2a22" },
  ],
  [
    /hydra/i,
    { accent: "#e2b15a", floor: "#1a2433", wall: "#101820", rug: "#24344a" },
  ],
  [
    /etsy|psalm/i,
    { accent: "#e08a62", floor: "#2a2118", wall: "#1a140f", rug: "#3d2e22" },
  ],
  [
    /personal|finance/i,
    { accent: "#d9a3ff", floor: "#241a2a", wall: "#17111b", rug: "#36263f" },
  ],
  [
    /group/i,
    { accent: "#8fd0b0", floor: "#172420", wall: "#101816", rug: "#234038" },
  ],
];

export function hashString(value: string): number {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function roomTheme(team: string): RoomTheme {
  for (const [re, theme] of FIXED_THEMES) if (re.test(team)) return theme;
  const hue = hashString(team) % 360;
  return {
    accent: `hsl(${hue} 48% 64%)`,
    floor: `hsl(${hue} 18% 14%)`,
    wall: `hsl(${hue} 18% 9%)`,
    rug: `hsl(${hue} 18% 20%)`,
  };
}
