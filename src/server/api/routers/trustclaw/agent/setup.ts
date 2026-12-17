import { randomUUID } from "node:crypto";
import { sampleLabComparison } from "~/server/lab/sample";
import { after } from "next/server";
import { ToolLoopAgent, stepCountIs } from "ai";
import type {
  ModelMessage,
  StopCondition,
  SystemModelMessage,
  ToolSet,
} from "ai";
import { db } from "~/server/clients/db";
import { isHydraConfigured } from "~/server/clients/hydradb";
import { hasComposioKey } from "~/server/clients/composio";
import { loadMcpTools } from "~/server/clients/mcp";
import {
  resolveAgentModel,
  usesChatCompletions,
  acceptsToolResultImages,
} from "./resolve-model";
import { buildSystemPrompt } from "./system-prompt";
import { isRadarUser } from "~/server/radar/access";
import { recordTurn, type TurnPart } from "../activity-memory";
import { createCustomTools } from "./tools";
import type { AskAgentContext } from "./tools/ask-agent";
import { isDatabaseError } from "./tools/failure";
import { memoryOptOut } from "./memory-opt-out";
import {
  fromChat,
  hasMemoryOffTurns,
  lastReplyMemoryOff,
  markMemoryOff,
} from "./memory-off-turns";
import { NO_MEMORIES, recallForTurn } from "./turn-recall";
import { getEnabledSkills } from "../skill-service";
import { selectSkillsForTurn } from "../skill-retrieval";
import { getContextWindow } from "./context/context-window";
import { pruneContext } from "./context/context-pruning";
import {
  loadContextMessages,
  buildContext,
  dropUnansweredUserTurns,
  toPrismaJson,
  runPostResponseTasks,
  sanitizeString,
  deepSanitize,
} from "./context/build-context";
import { loadEarlierFiles, withFiles } from "./context/attachments";
import {
  DEFAULT_COMPACTION_SETTINGS,
  type CompactionSettings,
} from "./context/token-estimation";
import { settleOnAbort } from "./settle-on-abort";
import { isContinuePrompt } from "./run-segments";
import { READ_SPACE, readNow, readSpaceSinceAsked } from "./space-read-since";
import { createSpaceSendCheck } from "./space-send-check";
import { listSpacesForUser } from "~/server/office/spaces/access";
import {
  ensureCompanyMembership,
  recallCompanyBrain,
  type CompanyRecall,
} from "~/server/office/spaces/company";
import { isCompanyMember } from "~/server/company/access";
import { assistantPartsFromSteps } from "./step-parts";
import { withNotice } from "./reply-notice";
import { resolveChatAgent } from "./chat-agent";
import { acceptsImages } from "./model-traits";
import { connectedAppsNote, loadConnectedApps } from "./connected-apps";
import { messagePreview } from "../message-preview";
import {
  isPending,
  steerPrompt,
  takePendingSteers,
  withInjections,
  type SteerInjection,
} from "./steer";
import { UNTITLED, titleFrom } from "./chat-title";
import { readLastRequest, settleLastRequest } from "./last-request";
import { isQuietHeartbeat } from "./agent-identity";
import { refreshAgentProfile } from "./agent-profile-service";
import { runCanDelegate } from "./handoff/handoff";
import { saveRoomDecision } from "./room-decision";
import {
  recallFromOtherAgents,
  withoutRecalled,
  type SharedRecallHit,
} from "./shared-recall";

const HEARTBEAT_HELD_MESSAGE =
  "Held: this is your own heartbeat, and the user isn't here, so you can't send, post, schedule, save or change anything. Prepare a draft if that helps, then call flag_for_user so the user can decide.";

const CONSULT_HELD_MESSAGE =
  "Held: another agent asked you this, not the user, so you can't send, schedule, save or change anything in this turn. Answer from what you know and can read, and say what you would do so the asking agent can put it to the user.";
import type { ReconstructedMessage } from "./types";

// What is taken away when the user turns memory off while a run is working.
const MEMORY_TOOLS = new Set([
  "memory_save",
  "memory_search",
  "memory_delete",
  "hydra_search",
  "hydra_relations",
]);

// A server function lives 300 seconds (maxDuration of the routes that run
// agents); this much of it can be used.
const MAX_RUN_MS = 290_000;

// Messages between two mentions that connected apps can't be used.
const APPS_NOTICE_EVERY = 10;

type MessageSource = "web" | "telegram" | "cron" | "whatsapp";

/**
 * Wraps every tool's execute function to sanitize its return value,
 * replacing lone Unicode surrogates with U+FFFD. Composio tool results
 * (e.g. scraped web pages, email bodies) can contain malformed Unicode
 * that produces invalid JSON when the AI SDK serializes the request
 * body for the Anthropic API.
 */
function sanitizeToolResults(tools: ToolSet): ToolSet {
  const wrapped: ToolSet = {};
  for (const [name, tool] of Object.entries(tools)) {
    if (tool.execute) {
      const originalExecute = tool.execute;
      wrapped[name] = {
        ...tool,
        execute: async (...args: Parameters<typeof originalExecute>) => {
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- tool execute returns unknown/any; deepSanitize preserves the shape
          const result = await settleOnAbort(
            originalExecute(...args),
            args[1]?.abortSignal,
          ).catch((error: unknown) => {
            if (!isDatabaseError(error)) throw error;
            console.error(`[agent] ${name} failed: ${error.message}`);
            throw new Error("That couldn't be done just now. Try again.");
          });
          // eslint-disable-next-line @typescript-eslint/no-unsafe-return
          return deepSanitize(result);
        },
      };
    } else {
      wrapped[name] = tool;
    }
  }
  return wrapped;
}

function isTurnPart(part: Record<string, unknown>): part is TurnPart {
  return (
    (part.type === "text" && typeof part.text === "string") ||
    (part.type === "dynamic-tool" && typeof part.toolName === "string")
  );
}

interface PrepareAgentRunParams {
  instanceId: string;
  userMessage: string;
  source: MessageSource;
  userMessageType?: "hidden";
  // Another of the user's agents is asking this one (ask_agent). The run
  // answers only: every write tool is held and it can't ask onward. `hidden`
  // keeps the exchange out of this thread (a room's asks stay in the room):
  // both rows are stored hidden, so neither the chat nor later turns see it.
  // `fromId` is the asking agent's chat.
  consult?: { from: string; fromId?: string; hidden?: boolean };
  // The agent's own periodic check (kind "agent_heartbeat"): it may read,
  // draft and flag, but every write is held.
  heartbeat?: boolean;
  // Another of the user's agents handed this one work (delegate_to_agent).
  // The run acts with its normal tools but cannot hand the work onward.
  handoff?: { id: string; from: string; fromId?: string };
  // Pins the run to a specific session (validated against the instance). The
  // web client sends this so a sidebar switch in another tab can't reroute an
  // in-flight message to the wrong conversation.
  conversationId?: string;
  // Routes the run into a dedicated named session (find-or-create) instead of
  // the user's active one - used by cron ("Scheduled tasks") and Telegram so
  // automated runs never pollute the chat the user currently has open.
  dedicatedConversationTitle?: string;
  // Files attached to this turn. Images/PDFs become native model parts;
  // text-like files (csv/txt/json/md) are inlined as text.
  attachments?: Array<{ name: string; mediaType: string; data: string }>;
  // Re-run of the conversation's last user turn: the user row is already in
  // the DB, so don't persist it again or append it to the built context (the
  // loaded history already ends with it). The caller removes the old reply.
  regenerate?: boolean;
  // A later segment of a long run: it goes on with the chat's last request,
  // what the user added to it included.
  continues?: boolean;
  // Replaces the default step cap - the web chat bounds each segment of a
  // long run by time as well (see run-segments.ts).
  stopWhen?: Array<StopCondition<ToolSet>>;
  // What memory recall and skill selection match against, when the turn's
  // message isn't the user's words (a scheduled task's tags). A retry and a
  // later segment use the whole request when it is left out.
  recallQuery?: string;
  // Memory was turned off for the request this run is part of: by the agent
  // that asks or hands over, or in an earlier segment. The run's own text is
  // checked either way.
  memoryOff?: boolean;
  // Told when a space is read for this run: what it answers holds the writes of
  // the agent that asked (space-send-check.ts).
  onSpaceRead?: () => void;
  // Loads only history written at or after this time, and no compaction
  // summary. Scheduled runs pass their own start time, so a run sees its task
  // (and its earlier segments) instead of every past run in the shared
  // conversation, which had grown to a million tokens of context per step.
  historySince?: Date;
  // When the server function this runs in started, if that was earlier.
  invocationStartedAt?: number;
}

interface PrepareAgentRunResult {
  agent: ToolLoopAgent;
  messages: ReconstructedMessage[];
  // The session this run resolved to (pinned, dedicated, or active).
  conversationId: string;
  // Tears down the run's MCP clients. onFinish closes them on a normal finish,
  // but aborted runs (Stop) and zero-step provider errors never reach onFinish
  // - callers MUST also invoke this from their own cleanup (it's idempotent).
  closeMcp: () => Promise<void>;
  // The pre-created assistant row this run fills.
  assistantMessageId: string;
  // Incognito turns load no history, so a later segment can't pick this one up.
  canResume: boolean;
}

type PrepareResult = { status: "ready"; result: PrepareAgentRunResult };

export async function prepareAgentRun(
  params: PrepareAgentRunParams,
): Promise<PrepareResult> {
  const {
    instanceId,
    userMessage,
    source,
    userMessageType,
    consult,
    heartbeat = false,
    handoff,
    conversationId: pinnedConversationId,
    dedicatedConversationTitle,
    attachments = [],
    regenerate = false,
    continues = false,
    stopWhen = [stepCountIs(100)],
    historySince,
    invocationStartedAt: startedAt = Date.now(),
  } = params;

  // Select only what this function reads - the full row drags every prompt
  // blob and encrypted key across the wire on EVERY agent turn.
  const instance = await db.composioClawInstance.findUnique({
    where: { id: instanceId },
    select: {
      userId: true,
      incognitoMode: true,
      activeMemoryBucket: true,
      activeConversationId: true,
      activePersonalityId: true,
      soulPrompt: true,
      identityPrompt: true,
      userPrompt: true,
      anthropicModel: true,
      composioApiKey: true,
    },
  });

  if (!instance) {
    throw new Error("Instance not found");
  }

  const user = await db.user.findUnique({
    where: { id: instance.userId },
    select: { timezone: true, email: true, emailVerified: true, name: true },
  });

  const userTimezone = user?.timezone ?? "UTC";
  // The spaces the user is in (docs/bot-office.md, Spaces): named in the
  // system prompt and searchable through space_search. An employee is put in
  // the company brain on the way, which is also recalled into every turn.
  const employee =
    user !== null &&
    isCompanyMember({ email: user.email, emailVerified: user.emailVerified });
  if (employee) {
    await ensureCompanyMembership({ id: instance.userId, ...user }).catch(
      (error: Error) =>
        console.error(`[company-brain] join failed: ${error.message}`),
    );
  }
  // Radar tools only for users who pass the Radar gate (D12).
  const radarUser =
    user !== null &&
    isRadarUser({ email: user.email, emailVerified: user.emailVerified });

  // Incognito is an interactive-surface privacy mode. Cron runs are unattended
  // and depend on memory/knowledge injection - a forgotten ghost toggle must
  // not silently gut scheduled tasks or hide their output.
  const incognito = instance.incognitoMode && source !== "cron";
  // Every read of a space is logged there with its question, so in incognito
  // there are none. With HydraDB they stay on, as they were.
  const spaces =
    incognito && !isHydraConfigured()
      ? []
      : await listSpacesForUser(instance.userId).catch(() => []);
  const companySpace = spaces.find((s) => s.company) ?? null;
  // Resolve which session this run writes to, in priority order:
  //   1. explicit pin from the caller (web client pins what it's viewing)
  //   2. dedicated named session (cron/telegram - never touches the active one)
  //   3. the instance's active session, lazily created if missing
  const conversationSelect = {
    id: true,
    title: true,
    kind: true,
    lastPersonalityId: true,
    personalityId: true,
    memoryBucket: true,
    memberIds: true,
    isAgent: true,
    agentRole: true,
    agentInstructions: true,
    threadParentId: true,
    threadRootMessageId: true,
    compactionCount: true,
    memoryFlushCount: true,
    lastCompactionSummary: true,
    lastCompactionAt: true,
    activeRunStartedAt: true,
  } as const;

  let conversation = pinnedConversationId
    ? await db.conversation.findFirst({
        where: { id: pinnedConversationId, instanceId },
        select: conversationSelect,
      })
    : null;

  if (!conversation && dedicatedConversationTitle) {
    conversation =
      (await db.conversation.findFirst({
        where: { instanceId, title: dedicatedConversationTitle },
        select: conversationSelect,
        orderBy: { createdAt: "asc" },
      })) ??
      (await db.conversation.create({
        data: { instanceId, title: dedicatedConversationTitle },
        select: conversationSelect,
      }));
  }

  if (!conversation && instance.activeConversationId) {
    conversation = await db.conversation.findFirst({
      where: { id: instance.activeConversationId, instanceId },
      select: conversationSelect,
    });
  }
  if (!conversation) {
    // Lazy create, race-safe: claim the active pointer only if it's still
    // unset; the loser of a concurrent race re-reads the winner's conversation
    // and deletes its own orphan.
    const created = await db.conversation.create({
      data: { instanceId, title: UNTITLED },
      select: conversationSelect,
    });
    const claimed = await db.composioClawInstance.updateMany({
      where: { id: instanceId, activeConversationId: null },
      data: { activeConversationId: created.id },
    });
    if (claimed.count === 0) {
      const fresh = await db.composioClawInstance.findUnique({
        where: { id: instanceId },
        select: { activeConversationId: true },
      });
      const winner = fresh?.activeConversationId
        ? await db.conversation.findFirst({
            where: { id: fresh.activeConversationId, instanceId },
            select: conversationSelect,
          })
        : null;
      if (winner) {
        // Best-effort orphan cleanup - never fail the run over it, but log so a
        // persistent failure (DB trouble) is visible rather than silent.
        await db.conversation
          .delete({ where: { id: created.id } })
          .catch((err) => {
            console.error(
              "[setup] orphan conversation cleanup failed",
              err instanceof Error ? err.message : err,
            );
          });
        conversation = winner;
      } else {
        conversation = created;
      }
    } else {
      conversation = created;
    }
  }
  const conversationId = conversation.id;

  // A retry and a later segment go on with the chat's last request. Anything
  // else starts one of its own, and what was added before this run began still
  // belongs to the last one.
  const goesOn = regenerate || continues;
  const lastRequest = incognito
    ? null
    : await settleLastRequest(
        conversationId,
        goesOn ? undefined : (conversation.activeRunStartedAt ?? undefined),
        regenerate,
      );
  const request = goesOn ? lastRequest : null;
  const recallQuery =
    params.recallQuery ?? ((request?.text ?? "") || userMessage);
  // Every run recalls and saves memories unless the user explicitly said
  // otherwise: incognito, or this request telling it not to. Something they add
  // while it is working can still turn it off.
  let memoryOptedOut =
    !incognito &&
    (params.memoryOff === true ||
      request?.memoryOff === true ||
      (continues && (await lastReplyMemoryOff(conversationId))) ||
      memoryOptOut(recallQuery));
  const memoryOff = incognito || memoryOptedOut;
  // Someone else's question, or a task: what was said here with memory turned
  // off isn't for them.
  const forOthers = Boolean(consult) || Boolean(handoff) || source === "cron";
  const leaveOutPrivate = forOthers && !memoryOff;

  // A thread is a side chat off another chat. It keeps its own history and
  // borrows its parent's identity: an agent's thread still speaks as that
  // agent, with its standing instructions, and its flags land on the agent.
  const threadParent = conversation.threadParentId
    ? await db.conversation.findFirst({
        where: {
          id: conversation.threadParentId,
          instanceId,
          deletedAt: null,
        },
        select: {
          id: true,
          title: true,
          isAgent: true,
          agentRole: true,
          agentInstructions: true,
        },
      })
    : null;
  const threadRoot =
    threadParent && conversation.threadRootMessageId
      ? await db.message.findFirst({
          where: {
            id: conversation.threadRootMessageId,
            conversationId: threadParent.id,
          },
          select: { role: true, content: true },
        })
      : null;
  const agentOwner = conversation.isAgent
    ? conversation
    : threadParent?.isAgent
      ? threadParent
      : null;

  // A group chat names its members so the prompt can tell it who to ask.
  const groupMembers =
    conversation.memberIds.length > 0 && !consult
      ? (
          await db.conversation.findMany({
            // A deleted agent leaves the room until it is restored.
            where: {
              instanceId,
              id: { in: conversation.memberIds },
              deletedAt: null,
            },
            select: { title: true },
          })
        ).map((member) => member.title)
      : [];

  // The chat is its own agent: its personality and bucket win over the
  // instance defaults (see chat-agent.ts).
  const chatAgent = resolveChatAgent(conversation, instance);
  const activeBucket = chatAgent.memoryBucket;

  // Active personality overrides the instance soul prompt when set.
  const activePersonality = chatAgent.personalityId
    ? await db.personality.findUnique({
        where: { id: chatAgent.personalityId },
        select: { name: true, prompt: true, instanceId: true },
      })
    : null;
  const personaApplies = activePersonality?.instanceId === instanceId;
  const effectiveSoulPrompt =
    personaApplies && activePersonality
      ? activePersonality.prompt
      : instance.soulPrompt;
  const activePersonalityName =
    personaApplies && activePersonality ? activePersonality.name : null;
  const currentPersonalityId =
    personaApplies && activePersonality ? chatAgent.personalityId : null;

  // Detect a mid-conversation personality switch. When it changes, the prior
  // assistant turns in this session anchor the model to the old tone; a
  // recency-positioned note on the new user turn forces the new voice. Only
  // for visible user turns - cron/incognito triggers don't need tone notes.
  // lastPersonalityId uses the sentinel "none" (not null) once a turn has run
  // with no persona, so off->on transitions are detectable; null still means
  // "no prior tracked turn" (fresh conversation - no note needed).
  const personaSwitched =
    !incognito &&
    !userMessageType &&
    !!conversation.lastPersonalityId &&
    conversation.lastPersonalityId !== (currentPersonalityId ?? "none");

  // When a persona is active it owns the voice. The onboarding-generated
  // identity prompt hard-codes "**Personality:**" / "**Writing Style:**" lines
  // that contradict it - strip those so the active persona isn't overridden by
  // a stale label the model would otherwise anchor on. (Format is produced by
  // assembleIdentityPrompt, so these line patterns are stable.)
  const effectiveIdentityPrompt =
    personaApplies && instance.identityPrompt
      ? instance.identityPrompt
          .replace(/^\*\*Personality:\*\*.*$/gm, "")
          .replace(/^\*\*Writing Style:\*\*.*$/gm, "")
      : instance.identityPrompt;

  const compactionSummary =
    incognito ||
    historySince ||
    (leaveOutPrivate &&
      conversation.lastCompactionAt &&
      (await hasMemoryOffTurns(conversationId, conversation.lastCompactionAt)))
      ? null
      : conversation.lastCompactionSummary;

  // Memory recall and enabled skills are independent reads that all feed
  // buildSystemPrompt() - fetch them concurrently instead of serially.
  // Incognito chats skip all recall; a request that opted out of memory still
  // gets its skills.
  const [memories, skills, companyRecall, otherAgents] = await Promise.all([
    memoryOff
      ? Promise.resolve(NO_MEMORIES)
      : recallForTurn(instanceId, recallQuery, activeBucket),
    incognito
      ? Promise.resolve([])
      : getEnabledSkills(instanceId).then((enabled) =>
          selectSkillsForTurn(enabled, instanceId, recallQuery),
        ),
    memoryOff || !companySpace
      ? Promise.resolve<CompanyRecall | null>(null)
      : recallCompanyBrain(instance.userId, recallQuery),
    // What the user's other agents already concluded on this (answers to
    // each other, handoff results, room decisions). Never throws.
    memoryOff
      ? Promise.resolve<SharedRecallHit[]>([])
      : recallFromOtherAgents({
          instanceId,
          selfConversationId: conversationId,
          query: recallQuery,
        }),
  ]);
  // The Lab re-runs a share of these recalls both ways, in the background.
  if (!memoryOff && !heartbeat) {
    sampleLabComparison({
      instanceId,
      userId: instance.userId,
      scope: "personal",
      surface: "chat_recall",
      corpus: "all",
      query: recallQuery,
    });
    if (companySpace) {
      sampleLabComparison({
        instanceId,
        userId: instance.userId,
        scope: "company",
        surface: "company_recall",
        corpus: "knowledge",
        query: recallQuery,
      });
    }
  }
  const sharedRecall = withoutRecalled(
    otherAgents,
    memories.relevant.map((note) => note.text),
  );
  // Handing work to another agent is for an ordinary run only.
  const canDelegate = runCanDelegate({
    consult: Boolean(consult),
    heartbeat,
    handoff: Boolean(handoff),
    incognito,
  });

  const systemPrompt = sanitizeString(
    buildSystemPrompt({
      soulPrompt: effectiveSoulPrompt,
      identityPrompt: effectiveIdentityPrompt,
      userPrompt: instance.userPrompt,
      activePersonalityName,
      memories,
      skills,
      hasCompactionSummary: !!compactionSummary,
      userTimezone,
      incognito,
      memoryOptOut: memoryOptedOut,
      hydra: isHydraConfigured(),
      connectedApps: hasComposioKey(instance.composioApiKey),
      radar: radarUser,
      sources: employee,
      spaces: spaces.map((s) => s.name),
      companyBrain: companySpace ? companySpace.name : null,
      companyRecall,
      consultFrom: consult?.from ?? null,
      handoffFrom: handoff?.from ?? null,
      sharedRecall,
      canDelegate,
      agent: agentOwner
        ? {
            name: agentOwner.title,
            role: agentOwner.agentRole,
            instructions: agentOwner.agentInstructions,
          }
        : null,
      thread: threadParent
        ? {
            parentName: threadParent.title,
            rootFrom: threadRoot?.role === "user" ? "user" : "assistant",
            rootText: threadRoot
              ? messagePreview(threadRoot.content, 4000)
              : "",
          }
        : null,
      canAskAgents: !consult && !incognito,
      groupMembers,
    }),
  );

  // The model sees a switch note when the persona just changed; the persisted
  // user message (below) stays the raw text. Turning a persona OFF needs the
  // note just as much - the prior turns anchor the old voice.
  let modelUserMessage = userMessage;
  if (personaSwitched) {
    modelUserMessage = activePersonalityName
      ? `[Your active personality was just switched to "${activePersonalityName}". Starting with this reply, fully adopt the ${activePersonalityName} voice and drop the previous tone entirely.]\n\n${userMessage}`
      : `[Your active personality was just turned off. Starting with this reply, drop that voice entirely and return to your default voice.]\n\n${userMessage}`;
  }

  // Anthropic prompt-caching options are meaningless to Chat Completions
  // providers (Kimi, DeepSeek, OpenRouter and the like).
  const chatCompletions = usesChatCompletions(instance.anthropicModel);

  const files = attachments.map((att) => ({
    id: randomUUID(),
    name: att.name,
    mediaType: att.mediaType,
    bytes: new Uint8Array(Buffer.from(att.data, "base64")),
  }));
  // Used to scrub the note from post-response tasks (memory flush) so the
  // switch instruction can never be saved as a durable "memory".
  const personaSwitchNoteRe =
    /^\[Your active personality was just (?:switched|turned off)[^\]]*\]\n\n/;

  const historyFrom =
    historySince &&
    (!conversation.lastCompactionAt ||
      historySince > conversation.lastCompactionAt)
      ? historySince
      : conversation.lastCompactionAt;
  const loadedMessages = incognito
    ? []
    : await loadContextMessages(conversationId, historyFrom);
  const steerable = source === "web" && !incognito && !consult && !heartbeat;
  const dbMessages = (
    source === "cron" ? dropUnansweredUserTurns(loadedMessages) : loadedMessages
  ).filter(
    (row) =>
      !(leaveOutPrivate && row.memoryOff) &&
      // Added since this run began: it is folded in at the next step.
      !isPending(row.content),
  );
  const earlierFiles = await loadEarlierFiles(instanceId, dbMessages);
  // Chat Completions providers reject file parts.
  const hasPicture = [...files, ...earlierFiles.values()].some((file) =>
    file.mediaType.startsWith("image/"),
  );
  const accepts = {
    images: !hasPicture || (await acceptsImages(instance.anthropicModel)),
    pdfs: !chatCompletions,
  };
  const aiMessages = buildContext(
    dbMessages,
    compactionSummary,
    // On regenerate the loaded history already ends with this user turn -
    // appending it again would send it to the model twice.
    regenerate ? null : withFiles(modelUserMessage, files, accepts),
    { byId: earlierFiles, accepts },
  );

  const contextWindow = getContextWindow(instance.anthropicModel);
  const { messages: prunedMessages } = pruneContext(aiMessages, contextWindow);
  // What may be remembered from this chat: what was said since it was last
  // summed up, without the earlier turns that had memory turned off.
  const rememberable = pruneContext(
    buildContext(
      dbMessages.filter((row) => !row.memoryOff),
      null,
      regenerate ? null : modelUserMessage,
    ),
    contextWindow,
  ).messages;

  // Add cache breakpoint to last history message (before new user message)
  // so the conversation prefix is cached across turns
  if (!chatCompletions && prunedMessages.length >= 2) {
    const lastHistoryIndex = prunedMessages.length - 2;
    const msg = prunedMessages[lastHistoryIndex]!;
    prunedMessages[lastHistoryIndex] = {
      ...msg,
      providerOptions: {
        anthropic: { cacheControl: { type: "ephemeral" } },
      },
    };
  }

  // Incognito messages are stored as `hidden` so they never re-enter
  // context loading or chat history on subsequent turns.
  const offThread = incognito || Boolean(consult?.hidden);
  const effectiveMessageType = offThread ? "hidden" : userMessageType;

  // When this request began.
  let requestAt = request?.at ?? new Date();
  const askedBy = consult?.fromId ?? handoff?.fromId;
  if (!regenerate) {
    const stored = await db.message.create({
      data: {
        instanceId,
        conversationId,
        role: "user",
        // Files are kept beside the message, which names them. A message
        // that stays off the thread (incognito) keeps only their names.
        content: [
          { type: "text", text: userMessage },
          ...files.map(({ id, name, mediaType, bytes }) => ({
            type: "file-attachment",
            name,
            mediaType,
            ...(offThread ? {} : { id, size: bytes.length }),
          })),
          ...(askedBy && !continues ? [fromChat(askedBy)] : []),
        ],
        ...(files.length > 0 &&
          !offThread && {
            attachments: {
              create: files.map(({ id, name, mediaType, bytes }) => ({
                id,
                instanceId,
                name,
                mimeType: mediaType,
                data: bytes,
              })),
            },
          }),
        source,
        ...(effectiveMessageType && { messageType: effectiveMessageType }),
        ...(memoryOff && { memoryOff: true }),
      },
      select: { createdAt: true },
    });
    if (!request) requestAt = stored.createdAt;
  }

  // Title and recency update up front for visible user messages. The persona
  // tracker (lastPersonalityId) is deliberately NOT advanced here - a run can
  // still fail at the Composio/model preconditions below, and advancing early
  // would consume the one-shot switch note so the retry loses the new voice.
  // It moves forward in onFinish, after a reply actually landed.
  if (!incognito && !regenerate) {
    const isVisible = !effectiveMessageType;
    if (isVisible) {
      await db.conversation.update({
        where: { id: conversationId },
        data: { lastMessageAt: new Date() },
      });
      // A title is read in more places than the message it comes from, so a
      // message with memory turned off doesn't give one, and the one it gave
      // before that was said is gone by now.
      if (
        !memoryOff &&
        (conversation.title === UNTITLED || lastRequest?.memoryOff)
      ) {
        await db.conversation.updateMany({
          where: { id: conversationId, title: UNTITLED },
          data: { title: titleFrom(userMessage) },
        });
      }
    }
  }

  // The Composio session (key load → connection setup → tool fetch) and the
  // user's MCP servers load independently, so run them concurrently - this is
  // ~300-600ms of wall-clock off every turn. Failures of either are isolated
  // and never block the run; MCP clients stay open for the run and are closed
  // in onFinish.
  const [apps, mcp] = await Promise.all([
    loadConnectedApps(instanceId, instance.composioApiKey),
    loadMcpTools(instanceId, {
      toolResultImages: acceptsToolResultImages(instance.anthropicModel),
    }),
  ]);
  // Said under the reply, so the user hears it even when the request needed no
  // app, but not under every reply while it lasts.
  const appsProblem = apps.problem;
  const appsNotice =
    appsProblem &&
    !consult &&
    !heartbeat &&
    !dbMessages
      .slice(-APPS_NOTICE_EVERY)
      .some((row) => JSON.stringify(row.content).includes(appsProblem))
      ? appsProblem
      : null;

  // Spaces the user is in give the run space_search; the first read, its own or
  // that of an agent it asks, arms the send check, which then holds every write
  // until the user says yes.
  const sendCheck = createSpaceSendCheck(
    consult
      ? CONSULT_HELD_MESSAGE
      : heartbeat
        ? HEARTBEAT_HELD_MESSAGE
        : undefined,
  );
  if (consult || heartbeat) sendCheck.arm();
  const onSpaceRead = () => {
    sendCheck.arm();
    params.onSpaceRead?.();
  };
  // What the person wrote here counts as their word, and what they wrote to the
  // agent that asks.
  const from = [
    { chat: conversationId },
    ...(askedBy ? [{ chat: askedBy, at: requestAt }] : []),
  ];
  // A later part of a long task, a scheduled task (also when it is asked again)
  // and another agent's message aren't started by the person: what was read in
  // this chat before holds them too, until the person writes again.
  const heldFromBefore =
    (isContinuePrompt(userMessage) ||
      regenerate ||
      source === "cron" ||
      askedBy) &&
    (await readSpaceSinceAsked([conversationId], {
      began: historySince,
      from,
    }));
  if (heldFromBefore) onSpaceRead();
  // So does what a tool finds in other chats.
  const onChatsRead = async (chats: string[]) => {
    if (chats.length === 0) return {};
    if (!(await readSpaceSinceAsked(chats, { from, hidden: true }))) return {};
    onSpaceRead();
    return { ...READ_SPACE, ...readNow() };
  };
  const asAgent: AskAgentContext = {
    conversationId: conversation.id,
    name: conversation.title,
    remember: !memoryOptedOut,
    room: conversation.memberIds.length > 0,
    onSpaceRead,
  };
  const customTools = createCustomTools(instanceId, userTimezone, {
    // A consulted agent answers; it doesn't ask onward (no chains or loops).
    agents: consult ? null : asAgent,
    delegate: canDelegate,
    agentThread:
      agentOwner && !consult ? { conversationId: agentOwner.id } : null,
    activeBucket,
    chat: {
      conversationId,
      since: loadedMessages[0]?.createdAt ?? requestAt,
    },
    onChatsRead,
    incognito,
    memory: !memoryOptedOut,
    userId: instance.userId,
    sources: employee,
    radar:
      radarUser && user
        ? { userId: instance.userId, email: user.email, conversationId }
        : null,
    spaces:
      spaces.length && user
        ? {
            userId: instance.userId,
            userName: user.name,
            spaces: spaces.map((s) => ({
              id: s.id,
              name: s.name,
              company: s.company,
            })),
            onRead: onSpaceRead,
            isPrivate: () => incognito || memoryOptedOut,
          }
        : null,
    companyMember:
      companySpace && user
        ? {
            id: instance.userId,
            email: user.email,
            emailVerified: user.emailVerified,
            name: user.name,
          }
        : null,
  });
  const allTools: ToolSet = sanitizeToolResults(
    sendCheck.guard({
      ...apps.tools,
      ...customTools,
      ...mcp.tools,
    }),
  );

  // Resolve the model first, on the user's own key. Fails closed with a PRECONDITION_FAILED
  // before we create the assistant row if the needed key is missing.
  const model = await resolveAgentModel(instanceId, instance.anthropicModel);

  // Pre-create assistant message row so we can update it in onFinish
  const assistantMessageRow = await db.message.create({
    data: {
      instanceId,
      conversationId,
      role: "assistant",
      content: toPrismaJson([]),
      source,
      ...(offThread && { messageType: "hidden" as const }),
      ...(memoryOff && { memoryOff: true }),
      // What the weekly scorecard counts as "asked for again".
      ...(regenerate && { regenerated: true }),
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    },
  });

  const steerInjections: SteerInjection<ModelMessage>[] = [];
  const agent = new ToolLoopAgent({
    model,
    instructions: {
      role: "system",
      content: appsProblem
        ? `${systemPrompt}\n\n${connectedAppsNote(appsProblem)}`
        : systemPrompt,
      ...(chatCompletions
        ? {}
        : {
            providerOptions: {
              anthropic: { cacheControl: { type: "ephemeral" } },
            },
          }),
    } satisfies SystemModelMessage,
    tools: allTools,
    stopWhen,
    // Messages the user adds while the run is working are folded in at the
    // next step (see steer.ts), so a task can be extended without waiting
    // for it to finish.
    ...(steerable
      ? {
          prepareStep: async ({ messages }: { messages: ModelMessage[] }) => {
            const added = await takePendingSteers(conversationId, {
              replyRowAt: assistantMessageRow.createdAt,
              memoryOff: memoryOptedOut,
            }).catch((error: Error) => {
              console.error(
                `[steer] reading additions failed: ${error.message}`,
              );
              return [] as string[];
            });
            for (const text of added) {
              steerInjections.push({
                at: messages.length,
                message: { role: "user", content: steerPrompt(text) },
              });
            }
            // "Don't save this" counts from here on, for all of the request.
            if (!memoryOptedOut && added.some(memoryOptOut)) {
              memoryOptedOut = true;
              asAgent.remember = false;
              await markMemoryOff(conversationId, requestAt);
            }
            return {
              ...(steerInjections.length > 0 && {
                messages: withInjections(messages, steerInjections),
              }),
              ...(memoryOptedOut &&
                !memoryOff && {
                  activeTools: Object.keys(allTools).filter(
                    (name) => !MEMORY_TOOLS.has(name),
                  ),
                }),
            };
          },
        }
      : {}),
    // Rate limits and overloads are the common transient failures, and the
    // SDK's default 2 retries (2s, 4s) gave up on them; retries honor the
    // provider's retry-after and stop when the run is aborted.
    maxRetries: 4,
    onFinish: async (result) => {
      try {
        const { totalUsage, steps } = result;
        const inputTokens = totalUsage.inputTokens ?? 0;
        const outputTokens = totalUsage.outputTokens ?? 0;
        const cacheReadTokens =
          totalUsage.inputTokenDetails?.cacheReadTokens ?? 0;
        const cacheWriteTokens =
          totalUsage.inputTokenDetails?.cacheWriteTokens ?? 0;

        const assistantParts = assistantPartsFromSteps(steps);

        // Update the pre-created assistant message with final content + totals
        await db.message.update({
          where: { id: assistantMessageRow.id },
          data: {
            content: toPrismaJson(
              appsNotice
                ? withNotice(assistantParts, appsNotice)
                : assistantParts,
            ),
            inputTokens,
            outputTokens,
            cacheReadTokens,
            cacheWriteTokens,
          },
        });

        // A reply landed - NOW advance the persona tracker ("none" sentinel
        // when no persona is active) so the switch note fired exactly once.
        if (!incognito) {
          await db.conversation
            .update({
              where: { id: conversationId },
              data: {
                lastPersonalityId: currentPersonalityId ?? "none",
                // The reply counts as news too, so an open chat fetches it.
                ...(!effectiveMessageType && { lastMessageAt: new Date() }),
              },
            })
            .catch(() => undefined);
        }

        // Fire-and-forget post-response tasks.
        // Context size = the FINAL step's usage (its inputTokens already span
        // the whole context). totalUsage sums every step, so a 5-step tool turn
        // would count the context 5x over and fire compaction/memory-flush on
        // conversations nowhere near the window.
        const lastStep = steps[steps.length - 1];
        const totalContextTokens =
          (lastStep?.usage.inputTokens ?? inputTokens) +
          (lastStep?.usage.outputTokens ?? outputTokens);
        const settings: CompactionSettings = {
          contextWindow,
          ...DEFAULT_COMPACTION_SETTINGS,
        };

        // Incognito turns never flush memory or compact - nothing persists.
        if (incognito) {
          return;
        }

        // "Don't save this" may have come while the last words were written: the
        // next segment answers it, but what is kept now must know.
        if (!memoryOptedOut && steerable) {
          const now = await readLastRequest(
            conversationId,
            undefined,
            regenerate,
          ).catch(() => null);
          if (now?.memoryOff) memoryOptedOut = true;
        }

        // Remember the whole turn (what was said, which tools ran and what
        // they touched) in HydraDB, next to the user's knowledge - unless
        // the user told this request not to use memory. Without site-wide
        // HydraDB the three below do nothing: past chats are searched in the
        // messages themselves.
        // A heartbeat that found nothing is not worth remembering: hourly
        // all-clears would bury the real turns in the knowledge layer.
        const quietHeartbeat =
          heartbeat &&
          isQuietHeartbeat(
            assistantParts
              .flatMap((part) => (part.type === "text" ? [part.text] : []))
              .join(""),
          );
        if (!memoryOptedOut && !quietHeartbeat) {
          void recordTurn({
            instanceId,
            conversationId,
            conversationTitle: conversation.title,
            assistantMessageId: assistantMessageRow.id,
            source,
            userText: userMessage,
            parts: assistantParts.filter(isTurnPart),
          });
          // A room turn in which members answered leaves its wrap-up in
          // memory as the room's decision, unless its writes are held.
          if (conversation.memberIds.length > 0 && !sendCheck.armed()) {
            void saveRoomDecision({
              instanceId,
              roomId: conversationId,
              roomName: conversation.title,
              assistantMessageId: assistantMessageRow.id,
              userText: recallQuery,
              parts: assistantParts.filter(isTurnPart),
            });
          }
          // The agent worked: its profile is rewritten if it is a day old.
          if (conversation.isAgent) {
            void refreshAgentProfile({ instanceId, conversationId });
          }
        }

        const flushSafeMessages = rememberable.map((m) =>
          m.role === "user" && typeof m.content === "string"
            ? { ...m, content: m.content.replace(personaSwitchNoteRe, "") }
            : m,
        );

        const left = runPostResponseTasks({
          instanceId,
          conversationId,
          conversation: {
            anthropicModel: instance.anthropicModel,
            compactionCount: conversation.compactionCount,
            memoryFlushCount: conversation.memoryFlushCount,
            lastCompactionSummary: conversation.lastCompactionSummary,
            lastCompactionAt: conversation.lastCompactionAt,
          },
          contextTokens: totalContextTokens,
          settings,
          remember:
            memoryOptedOut || heldFromBefore
              ? null
              : {
                  messages: flushSafeMessages,
                  saved: [...memories.alwaysOn, ...memories.relevant].map(
                    (note) => note.text,
                  ),
                },
          until: startedAt + MAX_RUN_MS,
        });
        try {
          // The server may stop once the reply has ended, and this goes on.
          after(left);
        } catch {
          // Outside of a request nothing stops it.
        }
      } catch (error) {
        console.error("[agent/onFinish] post-stream processing failed:", error);
      } finally {
        // NOTE: the resumable-stream pointer is cleared by the web chat route
        // (which owns the streamId) - clearing it here clobbered a live web
        // stream's pointer whenever a telegram/cron run on the same instance
        // finished first.
        await mcp
          .close()
          .catch((error) =>
            console.error("[agent/onFinish] mcp close failed:", error),
          );
      }
    },
  });

  return {
    status: "ready",
    result: {
      agent,
      messages: prunedMessages,
      conversationId,
      closeMcp: () => mcp.close(),
      assistantMessageId: assistantMessageRow.id,
      canResume: !incognito,
    },
  };
}

export type {
  PrepareAgentRunParams,
  PrepareResult,
  PrepareAgentRunResult,
  MessageSource,
};
