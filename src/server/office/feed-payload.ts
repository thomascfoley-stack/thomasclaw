import moment from "moment-timezone";
import { z } from "zod";
import type {
  OfficeBot,
  OfficeBotStatus,
  OfficeFeedSnapshot,
  OfficeUsage,
} from "./office-bot.schema";

// The status.json contract a feed pushes (docs/bot-office.md): the same file
// Grok Bot's Bot Office already regenerates, sent unchanged. Parsing is
// lenient per field (a bad value becomes null, a malformed entry is dropped)
// so one odd bot never rejects the whole snapshot; only a body without a
// bots array, or with too many bots, is refused.

export const MAX_FEED_BOTS = 200;
export const MAX_FEED_BYTES = 1_000_000;
const MAX_ITEMS = 20;
const NAME_MAX = 120;
const TEXT_MAX = 600;

const scalar = z
  .union([z.string(), z.number(), z.boolean()])
  .nullish()
  .catch(null);

const rawWait = z
  .object({ item: scalar, since: scalar })
  .partial()
  .nullable()
  .catch(null);
const rawWaitList = z.array(rawWait).nullish().catch(null);

const rawActivity = z
  .object({ at: scalar, text: scalar })
  .partial()
  .nullable()
  .catch(null);

const rawBot = z
  .object({
    id: scalar,
    name: scalar,
    team: scalar,
    role: scalar,
    status: scalar,
    currentTask: scalar,
    lastActiveAt: scalar,
    waitingOnThomas: rawWaitList,
    waitingOnYou: rawWaitList,
    waitingOn: rawWaitList,
    recentActivity: z.array(rawActivity).nullish().catch(null),
  })
  .partial()
  .nullable()
  .catch(null);

const rawUsage = z
  .object({
    plan: scalar,
    usedPercent: z.number().finite().nullish().catch(null),
    resetsAt: scalar,
    topConsumers: z
      .array(
        z
          .object({ name: scalar, share: scalar })
          .partial()
          .nullable()
          .catch(null),
      )
      .nullish()
      .catch(null),
  })
  .partial()
  .nullish()
  .catch(null);

export const officeFeedPayload = z.object({
  generatedAt: scalar,
  usage: rawUsage,
  bots: z
    .array(rawBot)
    .max(MAX_FEED_BOTS, `At most ${MAX_FEED_BOTS} bots per snapshot`),
});
export type OfficeFeedPayload = z.infer<typeof officeFeedPayload>;

type Scalar = z.infer<typeof scalar>;

function text(value: Scalar, max: number): string | null {
  if (value === null || value === undefined) return null;
  const s = String(value).replace(/\s+/g, " ").trim();
  if (!s) return null;
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function iso(value: Scalar): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const m = moment(value.trim(), moment.ISO_8601, true);
  return m.isValid() ? m.toISOString() : null;
}

const STATUS_ALIASES: Record<string, OfficeBotStatus> = {
  working: "working",
  busy: "working",
  active: "working",
  idle: "idle",
  waiting: "waiting",
  waiting_on_you: "waiting",
  waiting_on_user: "waiting",
  waiting_on_thomas: "waiting",
  blocked: "blocked",
  error: "blocked",
  offline: "offline",
  unknown: "unknown",
};

export function normalizeFeedStatus(value: Scalar): OfficeBotStatus {
  const key = String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  return STATUS_ALIASES[key] ?? "unknown";
}

function byNewest(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a < b ? 1 : -1;
}

function normalizeUsage(raw: z.infer<typeof rawUsage>): OfficeUsage | null {
  if (!raw) return null;
  const usage: OfficeUsage = {
    plan: text(raw.plan, NAME_MAX),
    usedPercent: raw.usedPercent ?? null,
    resetsAt: iso(raw.resetsAt) ?? text(raw.resetsAt, NAME_MAX),
    topConsumers: (raw.topConsumers ?? []).flatMap((c) => {
      const name = c ? text(c.name, NAME_MAX) : null;
      return name
        ? [{ name, share: text(c?.share ?? null, 16) ?? "unknown" }]
        : [];
    }),
  };
  const empty =
    usage.plan === null &&
    usage.usedPercent === null &&
    usage.resetsAt === null &&
    usage.topConsumers.length === 0;
  return empty ? null : usage;
}

export function normalizeFeedPayload(
  payload: OfficeFeedPayload,
): OfficeFeedSnapshot {
  const seen = new Set<string>();
  const bots: OfficeBot[] = [];
  payload.bots.forEach((raw, index) => {
    if (!raw) return;
    let id = text(raw.id, NAME_MAX) ?? `bot-${index}`;
    if (seen.has(id)) id = `${id}-${index}`;
    seen.add(id);
    const waits = raw.waitingOnThomas ?? raw.waitingOnYou ?? raw.waitingOn;
    bots.push({
      id: `feed:${id}`,
      source: "feed",
      kind: "agent",
      name: text(raw.name, NAME_MAX) ?? "Unnamed bot",
      team: text(raw.team, NAME_MAX) ?? "Unassigned",
      role: text(raw.role, TEXT_MAX),
      status: normalizeFeedStatus(raw.status),
      currentTask: text(raw.currentTask, TEXT_MAX),
      lastActiveAt: iso(raw.lastActiveAt),
      waitingOn: (waits ?? [])
        .flatMap((w) => {
          const item = w ? text(w.item, TEXT_MAX) : null;
          return item ? [{ item, since: iso(w?.since ?? null) }] : [];
        })
        .slice(0, MAX_ITEMS),
      recentActivity: (raw.recentActivity ?? [])
        .flatMap((a) => {
          const t = a ? text(a.text, TEXT_MAX) : null;
          return t ? [{ at: iso(a?.at ?? null), text: t }] : [];
        })
        .sort((a, b) => byNewest(a.at, b.at))
        .slice(0, MAX_ITEMS),
      action: null,
    });
  });
  return {
    generatedAt: iso(payload.generatedAt),
    usage: normalizeUsage(payload.usage),
    bots,
  };
}
