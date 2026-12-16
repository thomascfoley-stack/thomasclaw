import { createHash } from "node:crypto";
import moment from "moment-timezone";
import {
  HYDRA_MAX_DOCUMENT_BATCH,
  hydraCollectionFor,
  hydraIngestTextDocumentBatch,
  isHydraConfigured,
  type HydraTextDocument,
} from "~/server/clients/hydradb";
import { extractEmails, peopleTag } from "~/server/knowledge/people";
import type { OfficeBot } from "./office-bot.schema";

// Feed bots live in HydraDB too: one knowledge document per bot in the
// user's own collection, upserted under a stable id, so hydra_search and
// knowledge recall can answer "what is Gus waiting on?" and the graph links
// the bots' people to the rest of the user's world. Neon keeps only the
// latest snapshot for the floor.

const STATUS_LABEL: Record<OfficeBot["status"], string> = {
  working: "working",
  idle: "idle",
  waiting: "waiting on you",
  blocked: "blocked",
  offline: "offline",
  unknown: "unknown",
};

export function officeBotHydraId(feedId: string, botId: string): string {
  const digest = createHash("sha256")
    .update(`${feedId}:${botId}`)
    .digest("hex")
    .slice(0, 32);
  return `office_${digest}`;
}

function stamp(iso: string | null): string {
  return iso ? `${moment.utc(iso).format("YYYY-MM-DD HH:mm")} UTC` : "unknown";
}

export function renderOfficeBotDocument(params: {
  feedId: string;
  feedName: string;
  bot: OfficeBot;
  receivedAt: Date;
  // Without the times that move with every push.
  steady?: boolean;
}): HydraTextDocument {
  const { bot, feedName, steady } = params;
  const asOf = steady
    ? ""
    : `, as of ${stamp(params.receivedAt.toISOString())}`;
  const lines = [
    `${bot.name} is a bot on ${feedName} (team ${bot.team}). Status: ${STATUS_LABEL[bot.status]}${asOf}.`,
    bot.role ? `Role: ${bot.role}` : null,
    bot.currentTask ? `Current task: ${bot.currentTask}` : null,
    steady ? null : `Last active: ${stamp(bot.lastActiveAt)}`,
    bot.waitingOn.length
      ? `Waiting on you:\n${bot.waitingOn.map((w) => `- ${w.item} (since ${stamp(w.since)})`).join("\n")}`
      : null,
    bot.recentActivity.length
      ? `Recent activity:\n${bot.recentActivity.map((a) => `- ${stamp(a.at)}: ${a.text}`).join("\n")}`
      : null,
  ];
  const text = lines.filter(Boolean).join("\n");
  return {
    id: officeBotHydraId(params.feedId, bot.id),
    type: "office_bot",
    title: `${bot.name} (${bot.team}) on ${feedName}`.slice(0, 160),
    timestamp: params.receivedAt.toISOString(),
    text,
    additionalMetadata: {
      entity: "office_bot",
      feed: feedName.slice(0, 60),
      team: bot.team.slice(0, 60),
      status: bot.status,
      ...peopleTag(extractEmails(text)),
    },
  };
}

// One line of what a feed bot did, or one item it is waiting on the owner
// for. Each becomes its own document, so the history accumulates in
// HydraDB instead of being replaced by the bot's latest state.
export type OfficeLine = {
  bot: OfficeBot;
  kind: "activity" | "waiting";
  at: string | null;
  text: string;
};

export const MAX_LINES_PER_PUSH = 200;

function lineKey(botId: string, kind: string, at: string | null, text: string) {
  return `${botId}\u0000${kind}\u0000${at ?? ""}\u0000${text}`;
}

// Activity lines and waiting items that weren't in the previous snapshot.
export function newOfficeLines(
  previous: OfficeBot[],
  next: OfficeBot[],
  max = MAX_LINES_PER_PUSH,
): OfficeLine[] {
  const seen = new Set<string>();
  for (const b of previous) {
    for (const a of b.recentActivity)
      seen.add(lineKey(b.id, "activity", a.at, a.text));
    for (const w of b.waitingOn)
      seen.add(lineKey(b.id, "waiting", w.since, w.item));
  }
  const lines: OfficeLine[] = [];
  for (const bot of next) {
    for (const a of bot.recentActivity) {
      if (!seen.has(lineKey(bot.id, "activity", a.at, a.text))) {
        lines.push({ bot, kind: "activity", at: a.at, text: a.text });
      }
    }
    for (const w of bot.waitingOn) {
      if (!seen.has(lineKey(bot.id, "waiting", w.since, w.item))) {
        lines.push({ bot, kind: "waiting", at: w.since, text: w.item });
      }
    }
  }
  return lines.slice(0, max);
}

export function renderOfficeLineDocument(params: {
  feedId: string;
  feedName: string;
  line: OfficeLine;
  receivedAt: Date;
  // One document a day for a line that comes back with another time.
  daily?: boolean;
}): HydraTextDocument {
  const { line, feedName } = params;
  const keyAt = params.daily ? (line.at?.slice(0, 10) ?? null) : line.at;
  const id = createHash("sha256")
    .update(
      lineKey(`${params.feedId}:${line.bot.id}`, line.kind, keyAt, line.text),
    )
    .digest("hex")
    .slice(0, 32);
  const when = line.at ?? params.receivedAt.toISOString();
  const text =
    line.kind === "waiting"
      ? `${stamp(line.at)}: ${line.bot.name} (${line.bot.team}, on ${feedName}) is waiting on the owner: ${line.text}`
      : `${stamp(line.at)}: ${line.bot.name} (${line.bot.team}, on ${feedName}): ${line.text}`;
  return {
    id: `office_line_${id}`,
    type: line.kind === "waiting" ? "office_waiting" : "office_activity",
    title: `${line.bot.name}: ${line.text}`.slice(0, 160),
    timestamp: when,
    text,
    additionalMetadata: {
      entity: line.kind === "waiting" ? "office_waiting" : "office_activity",
      feed: feedName.slice(0, 60),
      team: line.bot.team.slice(0, 60),
      bot: line.bot.name.slice(0, 60),
      ...peopleTag(extractEmails(text)),
    },
  };
}

// The bots whose content differs from the previous snapshot (new ones too).
export function changedOfficeBots(
  previous: OfficeBot[],
  next: OfficeBot[],
): OfficeBot[] {
  const before = new Map(previous.map((b) => [b.id, JSON.stringify(b)]));
  return next.filter((b) => before.get(b.id) !== JSON.stringify(b));
}

// Never throws: the push already succeeded, and a context-layer hiccup only
// delays the mirror until the bot's next change.
export async function mirrorOfficeBots(params: {
  instanceId: string;
  feedId: string;
  feedName: string;
  bots: OfficeBot[];
  lines?: OfficeLine[];
  receivedAt: Date;
}): Promise<void> {
  const lines = params.lines ?? [];
  if (!isHydraConfigured()) return;
  if (params.bots.length === 0 && lines.length === 0) return;
  const collection = hydraCollectionFor(params.instanceId);
  const sources = [
    ...params.bots.map((bot) => renderOfficeBotDocument({ ...params, bot })),
    ...lines.map((line) => renderOfficeLineDocument({ ...params, line })),
  ];
  for (let i = 0; i < sources.length; i += HYDRA_MAX_DOCUMENT_BATCH) {
    const batch = sources.slice(i, i + HYDRA_MAX_DOCUMENT_BATCH);
    try {
      const results = await hydraIngestTextDocumentBatch({
        collection,
        sources: batch,
      });
      const failed = results.filter((r) => r.status === "failed");
      if (failed.length) {
        console.error(
          `[office] HydraDB didn't take ${failed.length} of ${batch.length} bot documents for ${params.instanceId}: ${failed[0]?.error ?? "unknown error"}`,
        );
      }
    } catch (error) {
      console.error(
        `[office] couldn't mirror bots for ${params.instanceId}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
