import "server-only";
import type { Prisma } from "~/generated/prisma/client";
import { db } from "~/server/clients/db";
import { canUseAssistantBrief } from "~/server/assistant/access";
import { isRadarUser } from "~/server/radar/access";
import { claudeKeySourceFor } from "~/server/api/routers/trustclaw/agent/resolve-model";
import { HEARTBEAT_JOB_KIND } from "~/server/api/routers/trustclaw/agent/agent-identity";
import {
  deletedAgentIds,
  notOnDeletedAgents,
} from "~/server/api/routers/trustclaw/deleted-agent-jobs";
import { syncSmokeBreakJob } from "./smoke-break/job";
import { SPACE_SMOKE_BREAK_JOB_KIND } from "./spaces/smoke-break-job";
import {
  agentBot,
  agentBotId,
  assistantThreadBot,
  cronBot,
  houseModelsStay,
  messageText,
  modelBots,
  officeAgentSelect,
  officeAgentWhere,
  officeConversationSelect,
  officeCronJobSelect,
  officeHeartbeatSelect,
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
const AGENT_DESKS = 24;
const RADAR_THREADS = 12;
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
}): Promise<{ bots: OfficeBot[]; agentCount: number }> {
  const { instanceId, now } = params;
  const since = new Date(now.getTime() - CHAT_WINDOW_MS);
  // A deleted agent and its paused jobs leave the floor until restored.
  const deletedAgents = await deletedAgentIds(instanceId);

  const [agents, assistantThread, cronJobs, heartbeats, sources, radar] =
    await Promise.all([
      db.conversation.findMany({
        where: officeAgentWhere(instanceId),
        orderBy: { lastMessageAt: "desc" },
        take: AGENT_DESKS,
        select: officeAgentSelect,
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
        // belongs to the space's floor, not this one. An agent's heartbeat
        // is part of the agent, not a task of its own.
        where: {
          instanceId,
          kind: { notIn: [SPACE_SMOKE_BREAK_JOB_KIND, HEARTBEAT_JOB_KIND] },
          ...notOnDeletedAgents(deletedAgents),
        },
        orderBy: [{ enabled: "desc" }, { nextRunAt: "asc" }, { id: "asc" }],
        take: CRON_DESKS,
        select: officeCronJobSelect,
      }),
      db.cronJob.findMany({
        where: { instanceId, kind: HEARTBEAT_JOB_KIND },
        select: officeHeartbeatSelect,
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
            db.conversation.findMany({
              where: {
                instanceId,
                kind: "chat",
                title: { startsWith: RADAR_CONVERSATION_PREFIX },
                lastMessageAt: { gte: since },
              },
              orderBy: { lastMessageAt: "desc" },
              take: RADAR_THREADS,
              select: officeConversationSelect,
            }),
          ])
        : null,
    ]);

  const threadIds = [
    ...agents.map((a) => a.id),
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
  // An agent that hasn't spoken this week still shows its latest reply:
  // one small lookup for each agent the loaded messages don't cover.
  const spoke = new Set(
    messages
      .filter((m) => m.role === "assistant" && messageText(m.content))
      .map((m) => m.conversationId),
  );
  const olderReplies = new Map(
    await Promise.all(
      agents
        .filter((a) => !spoke.has(a.id))
        .map(async (a) => {
          const reply = await db.message.findFirst({
            where: {
              conversationId: a.id,
              role: "assistant",
              messageType: "regular",
            },
            orderBy: { createdAt: "desc" },
            select: { content: true },
          });
          return [a.id, reply?.content ?? null] as const;
        }),
    ),
  );
  const heartbeatOf = new Map(heartbeats.map((h) => [h.conversationId, h]));
  const ownerOf = new Map(
    agents.map((a) => [a.id, { id: agentBotId(a.id), name: a.title }]),
  );
  const taskBot = (job: (typeof cronJobs)[number]) =>
    cronBot(
      job,
      now,
      job.conversationId ? ownerOf.get(job.conversationId) : undefined,
    );

  const bots: OfficeBot[] = [
    ...agents.map((a) =>
      agentBot(
        a,
        {
          messages,
          latestReply: olderReplies.get(a.id) ?? null,
          heartbeat: heartbeatOf.get(a.id) ?? null,
        },
        now,
      ),
    ),
    ...cronJobs.filter((j) => j.kind !== "assistant_brief").map(taskBot),
  ];
  if (params.assistant) {
    if (assistantThread) {
      bots.push(assistantThreadBot(assistantThread, messages, now));
    }
    bots.push(
      ...cronJobs.filter((j) => j.kind === "assistant_brief").map(taskBot),
      ...sources.map((s) => sourceBot(s, now)),
    );
  }
  if (radar) {
    const [scans, actions, radarConversations] = radar;
    bots.push(
      radarScannerBot(scans, now),
      radarDrafterBot(actions, radarConversations, now),
    );
  }
  return { bots, agentCount: agents.length };
}

// The user's agents as the smoke break hears them: who they are and their
// standing instructions, most recently active first.
export async function loadAgentSpeakers(instanceId: string) {
  return db.conversation.findMany({
    where: officeAgentWhere(instanceId),
    orderBy: { lastMessageAt: "desc" },
    take: AGENT_DESKS,
    select: {
      id: true,
      title: true,
      agentRole: true,
      agentInstructions: true,
    },
  });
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

  const app = instance
    ? await loadAppBots({
        userId,
        instanceId: instance.id,
        assistant: canUseAssistantBrief(user),
        radar: isRadarUser(user),
        now,
      })
    : { bots: [], agentCount: 0 };
  const snapshot = feed?.snapshot ? parseFeedSnapshot(feed.snapshot) : null;
  // The house models are guests until the user has a roster of their own.
  const guests =
    instance && houseModelsStay(app.agentCount)
      ? modelBots({
          selectedModel: instance.anthropicModel,
          claudeKey: claudeKeySourceFor(user, !!instance.anthropicApiKey),
        })
      : [];
  if (instance && options.ensureJob !== false)
    ensureSmokeBreakJobOnce(instance.id, instance.smokeBreakEnabled);

  return {
    now: now.toISOString(),
    bots: [...guests, ...app.bots, ...(snapshot?.bots ?? [])],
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
