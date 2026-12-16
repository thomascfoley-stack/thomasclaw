import type { RouterOutputs } from "~/clients/trpc";
import dayjs from "~/lib/dayjs";

export type OfficeData = RouterOutputs["office"]["getOffice"];
export type OfficeBot = OfficeData["bots"][number];
export type BotStatus = OfficeBot["status"];
export type Place =
  | "desk"
  | "nap"
  | "court"
  | "kitchen"
  | "lounge"
  | "bath"
  | "bench"
  | "stroll"
  | "walk"
  | "away"
  | "cabinet"
  | "rack"
  | "smoke";

export const NAP_AFTER_MIN = 70;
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

export const WHERE: Record<Place, string> = {
  desk: "At their desk",
  nap: "Nap room, sleeping",
  court: "Backyard tennis court",
  kitchen: "Kitchen, grabbing a coffee",
  lounge: "Lounge, on the couch",
  bath: "Bathroom break",
  bench: "Backyard bench",
  stroll: "Stretching their legs",
  walk: "Walking between rooms",
  away: "Not in the office",
  cabinet: "Filed in the records cabinet",
  rack: "On the data rack",
  smoke: "Out back at the dumpster",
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
  // The page's clock is a little behind: what just happened isn't "in a few
  // seconds".
  return dayjs(Math.min(ms, nowMs)).from(dayjs(nowMs));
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

export type RoomTheme = {
  accent: string;
  floor: string;
  wall: string;
  rug: string;
};

const FIXED_THEMES: [RegExp, RoomTheme][] = [
  [
    /^(agents|chats)$/i,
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
    accent: hslHex(hue, 0.48, 0.64),
    floor: hslHex(hue, 0.18, 0.14),
    wall: hslHex(hue, 0.18, 0.09),
    rug: hslHex(hue, 0.18, 0.2),
  };
}

function hslHex(h: number, s: number, l: number): string {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) =>
    l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return `#${[f(0), f(8), f(4)]
    .map((v) =>
      Math.round(v * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

// What a click on a bot leads to, for the hover card.
export function clickHint(action: OfficeBot["action"], touch: boolean): string {
  const verb = touch ? "Tap" : "Click";
  if (!action) return `${verb} for details`;
  if (action.kind === "chat") return `${verb} for details and Open chat`;
  if (action.kind === "schedule") {
    return `${verb} for details, Run now or ${action.enabled ? "Pause" : "Resume"}`;
  }
  if (action.kind === "model") return `${verb} for details and to chat with it`;
  return `${verb} for details and ${action.label}`;
}

// Bots with an ask that arrived since the inbox was last looked at.
export function freshWaitingIds(
  bots: Pick<OfficeBot, "id" | "waitingOn">[],
  seenAt: number | null,
): Set<string> {
  const out = new Set<string>();
  if (seenAt === null) return out;
  for (const bot of bots) {
    if (bot.waitingOn.some((w) => (msOf(w.since) ?? 0) > seenAt)) {
      out.add(bot.id);
    }
  }
  return out;
}
