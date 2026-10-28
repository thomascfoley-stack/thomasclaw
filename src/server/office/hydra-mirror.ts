import { createHash } from "node:crypto";
import moment from "moment-timezone";
import {
  HYDRA_MAX_APP_BATCH,
  hydraCollectionFor,
  hydraIngestAppKnowledgeBatch,
  isHydraConfigured,
  type HydraAppSource,
} from "~/server/clients/hydradb";
import { extractEmails, peopleTag } from "~/server/knowledge/people";
import type { OfficeBot } from "./office-bot.schema";

// Feed bots live in HydraDB too: one app-knowledge document per bot in the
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
}): HydraAppSource {
  const { bot, feedName } = params;
  const lines = [
    `${bot.name} is a bot on ${feedName} (team ${bot.team}). Status: ${STATUS_LABEL[bot.status]}, as of ${stamp(params.receivedAt.toISOString())}.`,
    bot.role ? `Role: ${bot.role}` : null,
    bot.currentTask ? `Current task: ${bot.currentTask}` : null,
    `Last active: ${stamp(bot.lastActiveAt)}`,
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
  receivedAt: Date;
}): Promise<void> {
  if (!isHydraConfigured() || params.bots.length === 0) return;
  const collection = hydraCollectionFor(params.instanceId);
  const sources = params.bots.map((bot) =>
    renderOfficeBotDocument({ ...params, bot }),
  );
  for (let i = 0; i < sources.length; i += HYDRA_MAX_APP_BATCH) {
    const batch = sources.slice(i, i + HYDRA_MAX_APP_BATCH);
    try {
      const results = await hydraIngestAppKnowledgeBatch({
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
