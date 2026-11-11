import moment from "moment-timezone";
import { z } from "zod";
import type { Prisma } from "~/generated/prisma/client";
import { SOURCE_KINDS, sourceKind } from "~/server/assistant/sources/kinds";
import { CLAUDE_MODEL_ID_PATTERN } from "~/server/api/routers/trustclaw/createInstance.schema";
import { agentColor } from "~/server/api/routers/trustclaw/agent/agent-identity";
import { messagePreview } from "~/server/api/routers/trustclaw/message-preview";
import { DEFAULT_CLAUDE_VOICE } from "./smoke-break/roster";
import type {
  OfficeActivity,
  OfficeBot,
  OfficeWaitItem,
} from "./office-bot.schema";

// This app's own agents as Bot Office desks, mapped from the rows that
// already describe them: the agents in the roster (Conversation.isAgent;
// activeRunStartedAt is the live run claim, AgentFlag what they need from
// the user), scheduled tasks (CronJob + CronRun), the Assistant thread,
// Assistant Sources (AssistantSource + AssistantSyncRun) and Radar
// (RadarScan, RadarAction). Pure functions over selected rows;
// load-office.ts queries.

export const OFFICE_TEAMS = {
  agents: "Agents",
  schedules: "Scheduled tasks",
  assistant: "Assistant",
  radar: "Radar",
} as const;

// Mirrors agent/run-registry.ts RUN_STALE_MS: an older claim is a dead run.
const RUN_STALE_MS = 5 * 60 * 1000;
// A segmented cron chain can run up to 30 segments of ~255s.
const CRON_RUN_STALE_MS = 3 * 60 * 60 * 1000;
// Mirrors server/cron/run-single-job.ts AUTO_PAUSE_THRESHOLD.
const AUTO_PAUSE_THRESHOLD = 3;
// Mirrors the Sources sync claim's stale reclaim.
const SOURCE_SYNC_STALE_MS = 10 * 60 * 1000;
const SCAN_STALE_MS = 6 * 60 * 60 * 1000;
const ACTIVITY_MAX = 5;
const TASK_MAX = 220;
const FLAG_MAX = 20;
const FLAG_DETAIL_MAX = 400;
// With this many agents the floor is the user's own: the house models
// stop being residents and stop joining the smoke break.
export const HOUSE_MODELS_UNTIL_AGENTS = 3;

export function houseModelsStay(agentCount: number): boolean {
  return agentCount < HOUSE_MODELS_UNTIL_AGENTS;
}

export const RADAR_CONVERSATION_PREFIX = "Radar · ";

function clamp(
  value: string | null | undefined,
  max = TASK_MAX,
): string | null {
  const s = (value ?? "").replace(/\s+/g, " ").trim();
  if (!s) return null;
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function isoOf(at: Date | null | undefined): string | null {
  return at ? at.toISOString() : null;
}

function fresh(at: Date | null | undefined, now: Date, maxMs: number) {
  return !!at && now.getTime() - at.getTime() < maxMs;
}

// ---------- agents and the Assistant thread ----------

const textParts = z.union([
  z.string(),
  z.array(
    z
      .object({ type: z.string(), text: z.string().optional() })
      .passthrough()
      .nullable()
      .catch(null),
  ),
]);

// The visible text of a stored message: user rows hold text parts, assistant
// rows hold text plus tool parts. Hidden prompts (Radar draft requests,
// segment continuations) start with a tag or bracket and are skipped.
export function messageText(content: Prisma.JsonValue): string | null {
  const parsed = textParts.safeParse(content);
  if (!parsed.success) return null;
  const raw =
    typeof parsed.data === "string"
      ? parsed.data
      : parsed.data
          .flatMap((p) => (p?.type === "text" && p.text ? [p.text] : []))
          .join(" ");
  const s = raw.replace(/\s+/g, " ").trim();
  if (!s || s.startsWith("<") || s.startsWith("[Automatic continuation")) {
    return null;
  }
  return s;
}

export const officeConversationSelect = {
  id: true,
  title: true,
  kind: true,
  activeRunStartedAt: true,
  lastMessageAt: true,
} satisfies Prisma.ConversationSelect;
export type OfficeConversationRow = Prisma.ConversationGetPayload<{
  select: typeof officeConversationSelect;
}>;

export const officeMessageSelect = {
  conversationId: true,
  role: true,
  source: true,
  content: true,
  createdAt: true,
} satisfies Prisma.MessageSelect;
export type OfficeMessageRow = Prisma.MessageGetPayload<{
  select: typeof officeMessageSelect;
}>;

// A thread's readable messages, newest first.
function threadLines(conversationId: string, messages: OfficeMessageRow[]) {
  return messages
    .filter((m) => m.conversationId === conversationId)
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .flatMap((m) => {
      const text = messageText(m.content);
      return text ? [{ ...m, text }] : [];
    });
}

function threadActivity(lines: ReturnType<typeof threadLines>) {
  return lines.slice(0, ACTIVITY_MAX).map((m) => ({
    at: m.createdAt.toISOString(),
    text: clamp(m.role === "user" ? `You: ${m.text}` : m.text) ?? "",
  }));
}

// Which chats are agents: named, long-lived, in the roster. History chats,
// the quick chat and rooms (group chats) are not on the floor.
export function officeAgentWhere(instanceId: string) {
  return {
    instanceId,
    kind: "chat",
    isAgent: true,
    isQuick: false,
    memberIds: { isEmpty: true },
    // A deleted agent leaves the floor until it is restored.
    deletedAt: null,
  } satisfies Prisma.ConversationWhereInput;
}

export const officeAgentSelect = {
  ...officeConversationSelect,
  agentRole: true,
  agentColor: true,
  agentShape: true,
  flags: {
    where: { resolvedAt: null },
    orderBy: { createdAt: "desc" },
    take: FLAG_MAX,
    select: { id: true, title: true, detail: true, createdAt: true },
  },
} satisfies Prisma.ConversationSelect;
export type OfficeAgentRow = Prisma.ConversationGetPayload<{
  select: typeof officeAgentSelect;
}>;

export const officeHeartbeatSelect = {
  conversationId: true,
  enabled: true,
  lastRunAt: true,
  nextRunAt: true,
  lastError: true,
} satisfies Prisma.CronJobSelect;
export type OfficeHeartbeatRow = Prisma.CronJobGetPayload<{
  select: typeof officeHeartbeatSelect;
}>;

export function agentBotId(conversationId: string): string {
  return `app:chat:${conversationId}`;
}

// One of the user's agents as a resident: working while its run claim is
// fresh, waiting while it has open flags, otherwise idle. Its headline is
// its latest reply.
export function agentBot(
  agent: OfficeAgentRow,
  context: {
    messages: OfficeMessageRow[];
    // The agent's latest reply, when it is older than the loaded messages.
    latestReply?: Prisma.JsonValue | null;
    heartbeat?: OfficeHeartbeatRow | null;
  },
  now: Date,
): OfficeBot {
  const live = fresh(agent.activeRunStartedAt, now, RUN_STALE_MS);
  const lines = threadLines(agent.id, context.messages);
  const lastUser = lines.find((m) => m.role === "user");
  const lastReply =
    lines.find((m) => m.role === "assistant")?.text ??
    (context.latestReply
      ? messagePreview(context.latestReply, TASK_MAX) || null
      : null);
  const role = agent.agentRole?.trim();
  const heartbeat = context.heartbeat ?? null;
  return {
    id: agentBotId(agent.id),
    source: "app",
    kind: "agent",
    name: agent.title,
    team: OFFICE_TEAMS.agents,
    role: role === undefined || role === "" ? null : role,
    status: live ? "working" : agent.flags.length ? "waiting" : "idle",
    currentTask: live
      ? clamp(lastUser ? `Working on: ${lastUser.text}` : "Working on a reply")
      : clamp(lastReply ?? lastUser?.text ?? null),
    lastActiveAt: isoOf(live ? agent.activeRunStartedAt : agent.lastMessageAt),
    waitingOn: agent.flags.map((flag) => ({
      item: clamp(flag.title) ?? "Needs you",
      since: flag.createdAt.toISOString(),
      detail: clamp(flag.detail, FLAG_DETAIL_MAX),
      flagId: flag.id,
    })),
    recentActivity: threadActivity(lines),
    action: { kind: "chat", conversationId: agent.id },
    look: {
      color: agentColor(agent.agentColor),
      look: agent.agentShape ?? "",
    },
    heartbeat: heartbeat
      ? {
          enabled: heartbeat.enabled,
          lastRunAt: isoOf(heartbeat.lastRunAt),
          nextRunAt: isoOf(heartbeat.nextRunAt),
          lastError: clamp(heartbeat.lastError, 160),
        }
      : null,
  };
}

export function assistantThreadBot(
  conversation: OfficeConversationRow,
  messages: OfficeMessageRow[],
  now: Date,
): OfficeBot {
  const live = fresh(conversation.activeRunStartedAt, now, RUN_STALE_MS);
  const lines = threadLines(conversation.id, messages);
  const lastUser = lines.find((m) => m.role === "user");
  const lastReply = lines.find((m) => m.role === "assistant");
  return {
    id: agentBotId(conversation.id),
    source: "app",
    kind: "agent",
    name: "Assistant",
    team: OFFICE_TEAMS.assistant,
    role: "Your Assistant: brief, drafts and connected sources",
    status: live ? "working" : "idle",
    currentTask: live
      ? clamp(lastUser ? `Working on: ${lastUser.text}` : "Working on a reply")
      : clamp(lastReply?.text ?? lastUser?.text ?? null),
    lastActiveAt: isoOf(
      live ? conversation.activeRunStartedAt : conversation.lastMessageAt,
    ),
    waitingOn: [],
    recentActivity: threadActivity(lines),
    action: {
      kind: "link",
      href: "/dashboard/assistant",
      label: "Open Assistant",
    },
  };
}

// ---------- scheduled tasks ----------

export const officeCronJobSelect = {
  id: true,
  kind: true,
  conversationId: true,
  expression: true,
  prompt: true,
  timezone: true,
  enabled: true,
  lastRunAt: true,
  nextRunAt: true,
  lastError: true,
  consecutiveFailures: true,
  runs: {
    orderBy: { startedAt: "desc" },
    take: ACTIVITY_MAX,
    select: {
      status: true,
      trigger: true,
      startedAt: true,
      finishedAt: true,
      error: true,
      resultText: true,
    },
  },
} satisfies Prisma.CronJobSelect;
export type OfficeCronJobRow = Prisma.CronJobGetPayload<{
  select: typeof officeCronJobSelect;
}>;

function scheduleName(job: OfficeCronJobRow): string {
  if (job.kind === "assistant_brief") return "Daily brief";
  const firstLine = job.prompt.split("\n")[0] ?? job.prompt;
  return clamp(firstLine, 48) ?? "Scheduled task";
}

// `owner` is the agent a task belongs to (CronJob.conversationId): its
// cabinet stands in the Agents room next to that agent.
export function cronBot(
  job: OfficeCronJobRow,
  now: Date,
  owner?: { id: string; name: string },
): OfficeBot {
  const latest = job.runs[0];
  const running =
    latest?.status === "running" &&
    fresh(latest.startedAt, now, CRON_RUN_STALE_MS);
  const autoPaused =
    !job.enabled && job.consecutiveFailures >= AUTO_PAUSE_THRESHOLD;
  const status = running
    ? "working"
    : autoPaused
      ? "blocked"
      : !job.enabled
        ? "offline"
        : latest?.status === "failed"
          ? "blocked"
          : "idle";
  const waitingOn: OfficeWaitItem[] = autoPaused
    ? [
        {
          item: `Paused after ${job.consecutiveFailures} failed runs${
            job.lastError ? `: ${clamp(job.lastError, 160)}` : ""
          }. Fix it, then resume.`,
          since: isoOf(
            latest?.finishedAt ?? latest?.startedAt ?? job.lastRunAt,
          ),
        },
      ]
    : [];
  const next =
    job.enabled && job.nextRunAt
      ? `Next run ${moment.tz(job.nextRunAt, job.timezone || "UTC").format("ddd MMM D, h:mm A z")}`
      : job.enabled
        ? "Next run not scheduled"
        : "Paused";
  const recentActivity: OfficeActivity[] = job.runs.map((run) => ({
    at: isoOf(run.finishedAt ?? run.startedAt),
    text:
      clamp(
        run.status === "running"
          ? `Started a ${run.trigger === "manual" ? "manual " : ""}run`
          : run.status === "failed"
            ? `Failed: ${run.error ?? "unknown error"}`
            : `Done: ${run.resultText ?? "finished"}`,
      ) ?? "",
  }));
  return {
    id: `app:cron:${job.id}`,
    source: "app",
    kind: "schedule",
    name: scheduleName(job),
    team: owner
      ? OFFICE_TEAMS.agents
      : job.kind === "assistant_brief"
        ? OFFICE_TEAMS.assistant
        : OFFICE_TEAMS.schedules,
    role: `${owner ? `${owner.name}'s task · ` : ""}${next} · runs on ${job.expression}`,
    status,
    currentTask: clamp(running ? `Running now: ${job.prompt}` : job.prompt),
    lastActiveAt: isoOf(
      latest?.finishedAt ?? latest?.startedAt ?? job.lastRunAt,
    ),
    waitingOn,
    recentActivity,
    action: { kind: "schedule", jobId: job.id, enabled: job.enabled },
    ...(owner ? { belongsTo: owner } : {}),
  };
}

// ---------- Assistant sources ----------

export const officeSourceSelect = {
  id: true,
  kind: true,
  toolkitSlug: true,
  status: true,
  recordCount: true,
  syncLockedAt: true,
  lastSyncStartedAt: true,
  lastSyncedAt: true,
  lastError: true,
  lastErrorAt: true,
  runs: {
    orderBy: { startedAt: "desc" },
    take: ACTIVITY_MAX,
    select: {
      status: true,
      trigger: true,
      startedAt: true,
      finishedAt: true,
      fetched: true,
      ingested: true,
      deleted: true,
      failed: true,
      error: true,
    },
  },
} satisfies Prisma.AssistantSourceSelect;
export type OfficeSourceRow = Prisma.AssistantSourceGetPayload<{
  select: typeof officeSourceSelect;
}>;

function sourceLabel(kind: string): string {
  const parsed = sourceKind.safeParse(kind);
  return parsed.success ? SOURCE_KINDS[parsed.data].label : kind;
}

export function sourceBot(source: OfficeSourceRow, now: Date): OfficeBot {
  const label = sourceLabel(source.kind);
  const syncing = fresh(source.syncLockedAt, now, SOURCE_SYNC_STALE_MS);
  const disconnected =
    source.status === "revoked" || source.status === "disconnected";
  const failing =
    !!source.lastErrorAt &&
    (!source.lastSyncedAt || source.lastErrorAt > source.lastSyncedAt);
  const status = syncing
    ? "working"
    : disconnected
      ? "blocked"
      : source.status === "paused"
        ? "offline"
        : failing
          ? "blocked"
          : "idle";
  const currentTask = syncing
    ? `Syncing ${label} into your knowledge`
    : disconnected
      ? `${label} connection is ${source.status}`
      : failing
        ? `Last sync failed: ${source.lastError ?? "unknown error"}`
        : source.status === "paused"
          ? "Paused"
          : `Up to date with ${source.recordCount} records`;
  return {
    id: `app:source:${source.id}`,
    source: "app",
    kind: "source",
    name: label,
    team: OFFICE_TEAMS.assistant,
    role: `Assistant source (${source.toolkitSlug}), ${source.recordCount} records`,
    status,
    currentTask: clamp(currentTask),
    lastActiveAt: isoOf(source.lastSyncStartedAt ?? source.lastSyncedAt),
    waitingOn: disconnected
      ? [
          {
            item: `Reconnect ${label} in Assistant > Sources`,
            since: isoOf(source.lastErrorAt),
          },
        ]
      : [],
    recentActivity: source.runs.map((run) => ({
      at: isoOf(run.finishedAt ?? run.startedAt),
      text:
        clamp(
          run.status === "running"
            ? `Started a ${run.trigger} sync`
            : run.error
              ? `Sync ${run.status}: ${run.error}`
              : `Sync ${run.status}: ${run.fetched} fetched, ${run.ingested} saved, ${run.deleted} removed`,
        ) ?? "",
    })),
    action: {
      kind: "link",
      href: "/dashboard/assistant/sources",
      label: "Open Sources",
    },
  };
}

// ---------- Radar ----------

export const officeScanSelect = {
  id: true,
  kind: true,
  trigger: true,
  status: true,
  statusChangedAt: true,
  startedAt: true,
  completedAt: true,
  error: true,
  signalsInserted: true,
  repsJoined: true,
  repsDeparted: true,
} satisfies Prisma.RadarScanSelect;
export type OfficeScanRow = Prisma.RadarScanGetPayload<{
  select: typeof officeScanSelect;
}>;

const SCAN_DONE = new Set(["completed", "partial", "failed"]);

function scanLine(scan: OfficeScanRow): string {
  const what = scan.kind === "roster" ? "Roster scan" : "Activity scan";
  if (!SCAN_DONE.has(scan.status)) return `${what} ${scan.status}`;
  if (scan.status === "failed") {
    return `${what} failed${scan.error ? `: ${scan.error}` : ""}`;
  }
  return scan.kind === "roster"
    ? `${what} ${scan.status}: ${scan.repsJoined} reps joined, ${scan.repsDeparted} left`
    : `${what} ${scan.status}: ${scan.signalsInserted} new signals`;
}

export function radarScannerBot(scans: OfficeScanRow[], now: Date): OfficeBot {
  const latest = scans[0];
  const running =
    !!latest &&
    !SCAN_DONE.has(latest.status) &&
    fresh(latest.statusChangedAt, now, SCAN_STALE_MS);
  const planLimit =
    latest?.status === "failed" &&
    (latest.error ?? "").startsWith("apify_plan_limit");
  const status = running
    ? "working"
    : latest?.status === "failed"
      ? "blocked"
      : latest
        ? "idle"
        : "unknown";
  return {
    id: "app:radar:scanner",
    source: "app",
    kind: "agent",
    name: "Radar scanner",
    team: OFFICE_TEAMS.radar,
    role: "Scans competitor reps' LinkedIn activity and rosters",
    status,
    currentTask: latest ? clamp(scanLine(latest)) : "No scans yet",
    lastActiveAt: isoOf(latest?.statusChangedAt),
    waitingOn: planLimit
      ? [
          {
            item: "Raise the Apify monthly usage limit (console.apify.com > Billing); scans are refused until then",
            since: isoOf(latest.completedAt ?? latest.statusChangedAt),
          },
        ]
      : [],
    recentActivity: scans.slice(0, ACTIVITY_MAX).map((scan) => ({
      at: isoOf(scan.completedAt ?? scan.statusChangedAt),
      text: clamp(scanLine(scan)) ?? "",
    })),
    action: { kind: "link", href: "/dashboard/radar", label: "Open Radar" },
  };
}

export const officeRadarActionSelect = {
  id: true,
  kind: true,
  status: true,
  summary: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.RadarActionSelect;
export type OfficeRadarActionRow = Prisma.RadarActionGetPayload<{
  select: typeof officeRadarActionSelect;
}>;

const ACTION_STATUS_LABEL: Record<string, string> = {
  draft: "Drafted",
  approved: "Approved",
  sending: "Sending",
  sent: "Sent",
  failed: "Failed",
  unknown: "Unconfirmed",
  cancelled: "Cancelled",
  done_manually: "Done by hand",
};

export function radarDrafterBot(
  actions: OfficeRadarActionRow[],
  radarConversations: OfficeConversationRow[],
  now: Date,
): OfficeBot {
  const live = radarConversations.find((c) =>
    fresh(c.activeRunStartedAt, now, RUN_STALE_MS),
  );
  const waitingOn: OfficeWaitItem[] = actions.flatMap((a) =>
    a.status === "draft"
      ? [{ item: `Review: ${a.summary}`, since: a.createdAt.toISOString() }]
      : a.status === "unknown"
        ? [
            {
              item: `Check whether this went out: ${a.summary}`,
              since: a.updatedAt.toISOString(),
            },
          ]
        : [],
  );
  const latest = actions[0];
  const status = live ? "working" : waitingOn.length ? "waiting" : "idle";
  const currentTask = live
    ? `Drafting for ${live.title.slice(RADAR_CONVERSATION_PREFIX.length)}`
    : waitingOn.length
      ? `${waitingOn.length} ${waitingOn.length === 1 ? "draft is" : "drafts are"} waiting for your review`
      : latest
        ? `${ACTION_STATUS_LABEL[latest.status] ?? latest.status}: ${latest.summary}`
        : "No drafts yet";
  const lastConversation = radarConversations[0]?.lastMessageAt;
  const lastAction = latest?.updatedAt;
  const lastActive =
    live?.activeRunStartedAt ??
    (lastConversation && lastAction
      ? lastConversation > lastAction
        ? lastConversation
        : lastAction
      : (lastConversation ?? lastAction ?? null));
  return {
    id: "app:radar:drafter",
    source: "app",
    kind: "agent",
    name: "Radar drafter",
    team: OFFICE_TEAMS.radar,
    role: "Drafts outreach and shares for Radar accounts",
    status,
    currentTask: clamp(currentTask),
    lastActiveAt: isoOf(lastActive),
    waitingOn: waitingOn.slice(0, 20),
    recentActivity: actions.slice(0, ACTIVITY_MAX).map((a) => ({
      at: a.updatedAt.toISOString(),
      text:
        clamp(`${ACTION_STATUS_LABEL[a.status] ?? a.status}: ${a.summary}`) ??
        "",
    })),
    action: { kind: "link", href: "/dashboard/radar", label: "Open Radar" },
  };
}

// ---------- house models ----------

export const MODELS_TEAM = "House models";

// DeepSeek, Kimi and Claude as guests while the user has fewer than three
// agents (houseModelsStay): pick one to chat on, and they come out to the
// 4 AM smoke break. The one the chat runs on is "working".
export function modelBots(params: {
  selectedModel: string;
  // Whose Anthropic key Claude runs on, if any (claudeKeySourceFor).
  claudeKey: "personal" | "company" | null;
}): OfficeBot[] {
  const resident = (
    key: string,
    name: string,
    modelId: string,
    role: string,
    available: boolean,
    unavailableNote: string,
  ): OfficeBot => {
    const selected = available && params.selectedModel === modelId;
    return {
      id: `app:model:${key}`,
      source: "app",
      kind: "agent",
      name,
      team: MODELS_TEAM,
      role,
      status: !available ? "offline" : selected ? "working" : "idle",
      currentTask: !available
        ? unavailableNote
        : selected
          ? "Your chat runs on this model right now"
          : "Available: pick it for a chat, or catch it at the 4 AM smoke break",
      lastActiveAt: null,
      waitingOn: [],
      recentActivity: [],
      action: available
        ? { kind: "model", modelId }
        : { kind: "link", href: "/dashboard/settings", label: "Open Settings" },
    };
  };
  return [
    resident(
      "deepseek",
      "DeepSeek",
      "house/deepseek-pro",
      "DeepSeek Pro, a free house model",
      true,
      "",
    ),
    resident(
      "kimi",
      "Kimi",
      "house/kimi-k3",
      "Kimi K3, the default free house model",
      true,
      "",
    ),
    resident(
      "claude",
      "Claude",
      CLAUDE_MODEL_ID_PATTERN.test(params.selectedModel)
        ? params.selectedModel
        : DEFAULT_CLAUDE_VOICE,
      params.claudeKey === "company"
        ? "Claude, on the company's Anthropic key"
        : "Claude, on your own Anthropic key",
      params.claudeKey !== null,
      "Add your Anthropic API key in Settings to wake Claude",
    ),
  ];
}
