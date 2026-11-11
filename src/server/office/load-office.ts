import "server-only";
import type { Prisma } from "~/generated/prisma/client";
import { db } from "~/server/clients/db";
import { canUseAssistantBrief } from "~/server/assistant/access";
import { isRadarUser } from "~/server/radar/access";
import { claudeKeySourceFor } from "~/server/api/routers/trustclaw/agent/resolve-model";
import {
  deletedAgentIds,
  notOnDeletedAgents,
} from "~/server/api/routers/trustclaw/deleted-agent-jobs";
import { syncSmokeBreakJob } from "./smoke-break/job";
import { SPACE_SMOKE_BREAK_JOB_KIND } from "./spaces/smoke-break-job";
import {
  chatBot,
  cronBot,
  isChatDesk,
  modelBots,
  officeConversationSelect,
  officeCronJobSelect,
  officeMessageSelect,
  officeRadarActionSelect,
  officeScanSelect,
  officeSourceSelect,
  radarDrafterBot,
  radarScannerBot,
  RADAR_CONVERSATION_PREFIX,
  sourceBot,
} from "./app-bots";
import {
  officeFeedSnapshot,
  type OfficeBot,
  type OfficeFeedSnapshot,
} from "./office-bot.schema";

const CHAT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

// The smoke break job is created the first time the office loads in this
// process with the break on; a settings change syncs it explicitly.
const ensured = new Set<string>();
function ensureSmokeBreakJobOnce(instanceId: string, enabled: boolean): void {
  if (!enabled || ensured.has(instanceId)) return;
  ensured.add(instanceId);
  void syncSmokeBreakJob(instanceId, true).catch((error: Error) => {
    ensured.delete(instanceId);
    console.error(
      `[office] couldn't schedule the smoke break: ${error.message}`,
    );
  });
}
const CHAT_DESKS = 8;
const CRON_DESKS = 24;
const RADAR_ACTIONS = 30;

export function parseFeedSnapshot(
  value: Prisma.JsonValue,
): OfficeFeedSnapshot | null {
  const parsed = officeFeedSnapshot.safeParse(value);
  return parsed.success ? parsed.data : null;
}

async function loadAppBots(params: {
  userId: string;
  instanceId: string;
  assistant: boolean;
  radar: boolean;
  now: Date;
}): Promise<OfficeBot[]> {
  const { instanceId, now } = params;
  const since = new Date(now.getTime() - CHAT_WINDOW_MS);
  // A deleted agent and its paused jobs leave the floor until restored.
  const deletedAgents = await deletedAgentIds(instanceId);

  const [conversations, assistantThread, cronJobs, sources, radar] =
    await Promise.all([
      db.conversation.findMany({
        where: {
          instanceId,
          kind: "chat",
          lastMessageAt: { gte: since },
          deletedAt: null,
        },
        orderBy: { lastMessageAt: "desc" },
        take: CHAT_DESKS * 3,
        select: officeConversationSelect,
      }),
      params.assistant
        ? db.conversation.findFirst({
            where: { instanceId, kind: "assistant" },
            orderBy: { createdAt: "asc" },
            select: officeConversationSelect,
          })
        : null,
      db.cronJob.findMany({
        // A space's smoke break job lives on its owner's instance but
        // belongs to the space's floor, not this one.
        where: {
          instanceId,
          kind: { not: SPACE_SMOKE_BREAK_JOB_KIND },
          ...notOnDeletedAgents(deletedAgents),
        },
        orderBy: [{ enabled: "desc" }, { nextRunAt: "asc" }, { id: "asc" }],
        take: CRON_DESKS,
        select: officeCronJobSelect,
      }),
      params.assistant
        ? db.assistantSource.findMany({
            where: { instanceId },
            orderBy: { createdAt: "asc" },
            select: officeSourceSelect,
          })
        : [],
      params.radar
        ? Promise.all([
            db.radarScan.findMany({
              orderBy: { startedAt: "desc" },
              take: 5,
              select: officeScanSelect,
            }),
            db.radarAction.findMany({
              where: { actorUserId: params.userId },
              orderBy: { updatedAt: "desc" },
              take: RADAR_ACTIONS,
              select: officeRadarActionSelect,
            }),
          ])
        : null,
    ]);

  const chatDesks = conversations.filter(isChatDesk).slice(0, CHAT_DESKS);
  const radarConversations = conversations.filter((c) =>
    c.title.startsWith(RADAR_CONVERSATION_PREFIX),
  );
  const threadIds = [
    ...chatDesks.map((c) => c.id),
    ...(assistantThread ? [assistantThread.id] : []),
  ];
  const messages = threadIds.length
    ? await db.message.findMany({
        where: {
          conversationId: { in: threadIds },
          messageType: "regular",
          role: { in: ["user", "assistant"] },
          createdAt: { gte: since },
        },
        orderBy: { createdAt: "desc" },
        take: threadIds.length * 12,
        select: officeMessageSelect,
      })
    : [];

  const bots: OfficeBot[] = [
    ...chatDesks.map((c) => chatBot(c, messages, now)),
    ...cronJobs
      .filter((j) => j.kind !== "assistant_brief")
      .map((j) => cronBot(j, now)),
  ];
  if (params.assistant) {
    if (assistantThread) {
      bots.push(
        chatBot(assistantThread, messages, now, { assistantThread: true }),
      );
    }
    bots.push(
      ...cronJobs
        .filter((j) => j.kind === "assistant_brief")
        .map((j) => cronBot(j, now)),
      ...sources.map((s) => sourceBot(s, now)),
    );
  }
  if (radar) {
    const [scans, actions] = radar;
    bots.push(
      radarScannerBot(scans, now),
      radarDrafterBot(actions, radarConversations, now),
    );
  }
  return bots;
}

export async function loadOffice(
  userId: string,
  now = new Date(),
  // ensureJob: schedule the user's smoke break on first load (the user's own
  // office does; a space loading a member's office doesn't).
  options: { ensureJob?: boolean } = {},
) {
  const [user, instance, feed] = await Promise.all([
    db.user.findUnique({
      where: { id: userId },
      select: { email: true, emailVerified: true },
    }),
    db.composioClawInstance.findUnique({
      where: { userId },
      select: {
        id: true,
        anthropicModel: true,
        anthropicApiKey: true,
        smokeBreakEnabled: true,
      },
    }),
    db.officeFeed.findUnique({
      where: { userId },
      select: {
        name: true,
        snapshot: true,
        generatedAt: true,
        receivedAt: true,
      },
    }),
  ]);

  const appBots = instance
    ? await loadAppBots({
        userId,
        instanceId: instance.id,
        assistant: canUseAssistantBrief(user),
        radar: isRadarUser(user),
        now,
      })
    : [];
  const snapshot = feed?.snapshot ? parseFeedSnapshot(feed.snapshot) : null;
  const residents = instance
    ? modelBots({
        selectedModel: instance.anthropicModel,
        claudeKey: claudeKeySourceFor(user, !!instance.anthropicApiKey),
      })
    : [];
  if (instance && options.ensureJob !== false)
    ensureSmokeBreakJobOnce(instance.id, instance.smokeBreakEnabled);

  return {
    now: now.toISOString(),
    bots: [...residents, ...appBots, ...(snapshot?.bots ?? [])],
    feed: feed
      ? {
          name: feed.name,
          receivedAt: feed.receivedAt?.toISOString() ?? null,
          generatedAt:
            feed.generatedAt?.toISOString() ?? snapshot?.generatedAt ?? null,
          usage: snapshot?.usage ?? null,
          botCount: snapshot?.bots.length ?? 0,
        }
      : null,
  };
}

export type OfficeView = Awaited<ReturnType<typeof loadOffice>>;

export async function loadOfficeForInstance(instanceId: string) {
  const instance = await db.composioClawInstance.findUnique({
    where: { id: instanceId },
    select: { userId: true },
  });
  return instance ? loadOffice(instance.userId) : null;
}
