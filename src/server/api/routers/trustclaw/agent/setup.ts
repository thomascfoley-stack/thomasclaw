import { ToolLoopAgent, stepCountIs } from "ai";
import type {
  ModelMessage,
  StopCondition,
  SystemModelMessage,
  ToolSet,
} from "ai";
import { db } from "~/server/clients/db";
import { isHydraConfigured } from "~/server/clients/hydradb";
import { getComposioForInstance } from "~/server/clients/composio";
import { loadMcpTools } from "~/server/clients/mcp";
import {
  ASSISTANT_CONVERSATION_KIND,
  ASSISTANT_CONVERSATION_TITLE,
} from "~/server/assistant/thread/conversation";
import {
  assistantSessionConfig,
  guardAssistantTools,
} from "~/server/assistant/thread/policy";
import { createAssistantTools } from "~/server/assistant/thread/tools";
import {
  resolveAgentModel,
  isHouseModel,
  acceptsToolResultImages,
} from "./resolve-model";
import { buildSystemPrompt } from "./system-prompt";
import { isRadarUser } from "~/server/radar/access";
import { recordTurn, type TurnPart } from "../activity-memory";
import {
  createCustomTools,
  createRadarReadTools,
  searchMemoriesForContext,
  getBucketMemories,
} from "./tools";
import type { TurnRecall } from "./tools/memory-search";
import { memoryOptOut } from "./memory-opt-out";
import { getAlwaysInjectBucketSlugs } from "../bucket-service";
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
import {
  DEFAULT_COMPACTION_SETTINGS,
  type CompactionSettings,
} from "./context/token-estimation";
import { settleOnAbort } from "./settle-on-abort";
import { createSpaceSendCheck } from "./space-send-check";
import { listSpacesForUser } from "~/server/office/spaces/access";
import {
  ensureCompanyMembership,
  recallCompanyBrain,
  type CompanyRecall,
} from "~/server/office/spaces/company";
import { isCompanyMember } from "~/server/company/access";
import { assistantPartsFromSteps } from "./step-parts";
import { resolveChatAgent } from "./chat-agent";
import {
  steerPrompt,
  takePendingSteers,
  withInjections,
  type SteerInjection,
} from "./steer";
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
          );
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
  // answers only: every write tool is held and it can't ask onward.
  consult?: { from: string };
  // The agent's own periodic check (kind "agent_heartbeat"): it may read,
  // draft and flag, but every write is held.
  heartbeat?: boolean;
  // Another of the user's agents handed this one work (delegate_to_agent).
  // The run acts with its normal tools but cannot hand the work onward.
  handoff?: { id: string; from: string };
  // Pins the run to a specific session (validated against the instance). The
  // web client sends this so a sidebar switch in another tab can't reroute an
  // in-flight message to the wrong conversation.
  conversationId?: string;
  // Routes the run into a dedicated named session (find-or-create) instead of
  // the user's active one - used by cron ("Scheduled tasks") and Telegram so
  // automated runs never pollute the chat the user currently has open.
  dedicatedConversationTitle?: string;
  // Routes the run into the instance's one Assistant thread (find-or-create
  // by kind). Telegram uses this when the user routed it to the Assistant.
  dedicatedConversationKind?: "assistant";
  // Files attached to this turn. Images/PDFs become native model parts;
  // text-like files (csv/txt/json/md) are inlined as text.
  attachments?: Array<{ name: string; mediaType: string; data: string }>;
  // Re-run of the conversation's last user turn: the user row is already in
  // the DB, so don't persist it again or append it to the built context (the
  // loaded history already ends with it). The caller removes the old reply.
  regenerate?: boolean;
  // Replaces the default step cap - the web chat bounds each segment of a
  // long run by time as well (see run-segments.ts).
  stopWhen?: Array<StopCondition<ToolSet>>;
  // What memory recall and skill selection match against, when the turn's
  // message isn't the user's words (a continuation segment's hidden prompt).
  recallQuery?: string;
  // Loads only history written at or after this time, and no compaction
  // summary. Scheduled runs pass their own start time, so a run sees its task
  // (and its earlier segments) instead of every past run in the shared
  // conversation, which had grown to a million tokens of context per step.
  historySince?: Date;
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
    dedicatedConversationKind,
    attachments = [],
    regenerate = false,
    stopWhen = [stepCountIs(100)],
    recallQuery = userMessage,
    historySince,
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
  if (employee && isHydraConfigured()) {
    await ensureCompanyMembership({ id: instance.userId, ...user }).catch(
      (error: Error) =>
        console.error(`[company-brain] join failed: ${error.message}`),
    );
  }
  const spaces = isHydraConfigured()
    ? await listSpacesForUser(instance.userId).catch(() => [])
    : [];
  const companySpace = spaces.find((s) => s.company) ?? null;
  // Radar tools only for users who pass the Radar gate (D12).
  const radarUser =
    user !== null &&
    isRadarUser({ email: user.email, emailVerified: user.emailVerified });

  // Incognito is an interactive-surface privacy mode. Cron runs are unattended
  // and depend on memory/knowledge injection - a forgotten ghost toggle must
  // not silently gut scheduled tasks or hide their output.
  const incognito = instance.incognitoMode && source !== "cron";
  // Every run recalls and writes HydraDB memory unless the user explicitly
  // said otherwise: incognito, or this request telling it not to.
  const memoryOptedOut = !incognito && memoryOptOut(recallQuery);
  const memoryOff = incognito || memoryOptedOut;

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
    compactionCount: true,
    memoryFlushCount: true,
    lastCompactionSummary: true,
    lastCompactionAt: true,
  } as const;

  let conversation = pinnedConversationId
    ? await db.conversation.findFirst({
        where: { id: pinnedConversationId, instanceId },
        select: conversationSelect,
      })
    : null;

  if (!conversation && dedicatedConversationKind === "assistant") {
    conversation =
      (await db.conversation.findFirst({
        where: { instanceId, kind: ASSISTANT_CONVERSATION_KIND },
        select: conversationSelect,
        orderBy: { createdAt: "asc" },
      })) ??
      (await db.conversation.create({
        data: {
          instanceId,
          title: ASSISTANT_CONVERSATION_TITLE,
          kind: ASSISTANT_CONVERSATION_KIND,
        },
        select: conversationSelect,
      }));
  }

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
      data: { instanceId, title: "New chat" },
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
  // The Assistant thread keeps its restricted tool set whatever surface the
  // turn came from and whether or not the pilot flag is still on: a thread
  // that once had the boundary never silently loses it.
  const assistantThread = conversation.kind === ASSISTANT_CONVERSATION_KIND;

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

  // Memory recall, always-inject product knowledge, and enabled skills are
  // independent reads that all feed buildSystemPrompt() - fetch them
  // concurrently instead of serially. Incognito chats skip all recall; a
  // request that opted out of memory still gets its skills.
  const [recall, productKnowledge, skills, companyRecall, otherAgents] =
    await Promise.all([
      memoryOff
        ? Promise.resolve<TurnRecall>({ memories: [], failed: false })
        : searchMemoriesForContext(instanceId, recallQuery, activeBucket),
      memoryOff
        ? Promise.resolve<string[]>([])
        : getAlwaysInjectBucketSlugs(instanceId).then((buckets) =>
            Promise.all(
              buckets.map((bucket) =>
                getBucketMemories(instanceId, bucket, recallQuery),
              ),
            ).then((lists) => lists.flat()),
          ),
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
  const sharedRecall = withoutRecalled(otherAgents, recall.memories);
  // Handing work to another agent is for an ordinary run only.
  const canDelegate = runCanDelegate({
    consult: Boolean(consult),
    heartbeat,
    handoff: Boolean(handoff),
    assistantThread,
    incognito,
  });

  const systemPrompt = sanitizeString(
    buildSystemPrompt({
      soulPrompt: effectiveSoulPrompt,
      identityPrompt: effectiveIdentityPrompt,
      userPrompt: instance.userPrompt,
      activePersonalityName,
      relevantMemories: recall.memories,
      recallFailed: recall.failed,
      productKnowledge,
      skills,
      hasCompactionSummary: !!conversation.lastCompactionSummary,
      userTimezone,
      // The unhinged house persona is the DEFAULT skin for house models, not a
      // hard mode: an explicitly selected personality wins on any model.
      // Otherwise the personality toggle silently does nothing for everyone on
      // free Kimi/DeepSeek (the mainstream path since key-less onboarding).
      uncensored: isHouseModel(instance.anthropicModel) && !personaApplies,
      incognito,
      memoryOptOut: memoryOptedOut,
      hydra: isHydraConfigured(),
      radar: radarUser && !assistantThread,
      assistant: assistantThread,
      spaces: spaces.map((s) => s.name),
      companyBrain: companySpace ? companySpace.name : null,
      companyRecall,
      consultFrom: consult?.from ?? null,
      handoffFrom: handoff?.from ?? null,
      sharedRecall,
      canDelegate,
      agent: conversation.isAgent
        ? {
            name: conversation.title,
            role: conversation.agentRole,
            instructions: conversation.agentInstructions,
          }
        : null,
      canAskAgents: !consult && !assistantThread && !incognito,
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

  // Anthropic prompt-caching options are meaningless to OpenAI-compatible house
  // models - only attach them for Anthropic-backed models.
  const isHouse = isHouseModel(instance.anthropicModel);

  // Build attachment parts. Images are native model parts everywhere; PDFs are
  // native parts only on Anthropic-backed models (the OpenAI-compatible chat
  // completions path the house models use rejects file parts); text-like files
  // are inlined into the message text. The persisted message stores lightweight
  // markers only (no bytes), so DB and future context stay lean - attachments
  // inform the turn they're sent on.
  type ImagePart = { type: "image"; image: Uint8Array; mediaType: string };
  type FilePart = {
    type: "file";
    data: Uint8Array;
    mediaType: string;
    filename: string;
  };
  const mediaParts: Array<ImagePart | FilePart> = [];
  const attachmentMarkers: Array<{
    type: "file-attachment";
    name: string;
    mediaType: string;
  }> = [];
  const TEXT_FILE_RE = /\.(csv|tsv|txt|md|markdown|json|ya?ml|xml|log)$/i;
  const isTextual = (a: { name: string; mediaType: string }) =>
    a.mediaType.startsWith("text/") ||
    ["application/json", "application/xml", "application/csv"].includes(
      a.mediaType,
    ) ||
    TEXT_FILE_RE.test(a.name);

  for (const att of attachments) {
    attachmentMarkers.push({
      type: "file-attachment",
      name: att.name,
      mediaType: att.mediaType,
    });
    const bytes = Buffer.from(att.data, "base64");
    if (att.mediaType.startsWith("image/")) {
      mediaParts.push({
        type: "image",
        image: new Uint8Array(bytes),
        mediaType: att.mediaType,
      });
    } else if (att.mediaType === "application/pdf" && !isHouse) {
      mediaParts.push({
        type: "file",
        data: new Uint8Array(bytes),
        mediaType: "application/pdf",
        filename: att.name,
      });
    } else if (att.mediaType === "application/pdf") {
      modelUserMessage += `\n\n[Attached PDF "${att.name}" - the free house models can't read PDFs natively; ask the user to share it as text/CSV or switch to a Claude model to read it directly.]`;
    } else if (isTextual(att)) {
      const text = bytes.toString("utf8").slice(0, 200_000);
      modelUserMessage += `\n\n--- Attached file: ${att.name} ---\n${text}`;
    } else {
      modelUserMessage += `\n\n[Attached file "${att.name}" (${att.mediaType}) - unsupported format; ask the user to share it as PDF, CSV, or text if you need its contents.]`;
    }
  }

  const userContent =
    mediaParts.length > 0
      ? [{ type: "text" as const, text: modelUserMessage }, ...mediaParts]
      : modelUserMessage;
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
  // Anything the user added to a run that has since ended is in the
  // transcript just loaded, so it is no longer waiting to be picked up.
  const steerable = source === "web" && !incognito && !consult && !heartbeat;
  if (steerable) {
    await takePendingSteers(conversationId).catch((error: Error) =>
      console.error(
        `[steer] settling loaded additions failed: ${error.message}`,
      ),
    );
  }
  const dbMessages =
    source === "cron"
      ? dropUnansweredUserTurns(loadedMessages)
      : loadedMessages;
  const aiMessages = buildContext(
    dbMessages,
    incognito || historySince ? null : conversation.lastCompactionSummary,
    // On regenerate the loaded history already ends with this user turn -
    // appending it again would send it to the model twice.
    regenerate ? null : userContent,
  );

  const contextWindow = getContextWindow(instance.anthropicModel);
  const { messages: prunedMessages } = pruneContext(aiMessages, contextWindow);

  // Add cache breakpoint to last history message (before new user message)
  // so the conversation prefix is cached across turns
  if (!isHouse && prunedMessages.length >= 2) {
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
  const effectiveMessageType = incognito ? "hidden" : userMessageType;

  if (!regenerate) {
    await db.message.create({
      data: {
        instanceId,
        conversationId,
        role: "user",
        content: [{ type: "text", text: userMessage }, ...attachmentMarkers],
        source,
        ...(effectiveMessageType && { messageType: effectiveMessageType }),
      },
    });
  }

  // Title and recency update up front for visible user messages. The persona
  // tracker (lastPersonalityId) is deliberately NOT advanced here - a run can
  // still fail at the Composio/model preconditions below, and advancing early
  // would consume the one-shot switch note so the retry loses the new voice.
  // It moves forward in onFinish, after a reply actually landed.
  if (!incognito && !regenerate) {
    const isVisible = !effectiveMessageType;
    const isFirstTitle = conversation.title === "New chat";
    if (isVisible) {
      await db.conversation.update({
        where: { id: conversationId },
        data: {
          lastMessageAt: new Date(),
          ...(isFirstTitle && {
            title: userMessage.trim().slice(0, 60) || "New chat",
          }),
        },
      });
    }
  }

  // The Composio session (key load → connection setup → tool fetch) and the
  // user's MCP servers load independently, so run them concurrently - this is
  // ~300-600ms of wall-clock off every turn. MCP per-server failures are
  // isolated and never block the run; clients stay open for the run and are
  // closed in onFinish.
  const [composioTools, mcp] = await Promise.all([
    (async () => {
      const { client: composio, composioUserId } =
        await getComposioForInstance(instanceId);
      if (assistantThread) {
        // Provider-side restriction first; if the Tool Router rejects the
        // config the plain session is still wrapped by the policy guard, which
        // is the enforced boundary either way.
        let session;
        try {
          session = await composio.create(
            composioUserId,
            assistantSessionConfig(),
          );
        } catch (err) {
          console.error(
            "[setup] assistant session config rejected, falling back to guard only",
            err instanceof Error ? err.message : err,
          );
          session = await composio.create(composioUserId, {
            manageConnections: false,
          });
        }
        return guardAssistantTools(await session.tools());
      }
      const session = await composio.create(composioUserId, {
        manageConnections: {
          waitForConnections: true,
        },
      });
      return session.tools();
    })(),
    // User-configured MCP servers are open-ended tool paths; the Assistant
    // thread never loads them.
    assistantThread
      ? Promise.resolve({ tools: {} as ToolSet, close: async () => undefined })
      : loadMcpTools(instanceId, {
          toolResultImages: acceptsToolResultImages(instance.anthropicModel),
        }),
  ]);

  // Spaces the user is in give the run space_search; the first read arms
  // the send check, which then holds every write until the user says yes.
  const sendCheck = createSpaceSendCheck(
    consult
      ? CONSULT_HELD_MESSAGE
      : heartbeat
        ? HEARTBEAT_HELD_MESSAGE
        : undefined,
  );
  if (consult || heartbeat) sendCheck.arm();
  const customTools = createCustomTools(instanceId, userTimezone, {
    // A consulted agent answers; it doesn't ask onward (no chains or loops).
    agents:
      consult || assistantThread
        ? null
        : {
            conversationId: conversation.id,
            name: conversation.title,
            remember: !memoryOptedOut,
          },
    delegate: canDelegate,
    agentThread:
      conversation.isAgent && !consult
        ? { conversationId: conversation.id }
        : null,
    activeBucket,
    incognito,
    memory: !memoryOptedOut,
    radar:
      radarUser && user && !assistantThread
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
            onRead: sendCheck.arm,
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
  if (assistantThread) {
    // No schedules or images from the Assistant thread: automations are
    // suggested in text and created by the user elsewhere.
    delete customTools.schedule;
    delete customTools.generate_image;
    Object.assign(
      customTools,
      createAssistantTools({ instanceId, userId: instance.userId }),
      // Radar users read the team's Radar here too; its write tools stay out.
      radarUser ? createRadarReadTools(isHydraConfigured()) : {},
    );
  }

  const allTools: ToolSet = sanitizeToolResults(
    sendCheck.guard({
      ...composioTools,
      ...customTools,
      ...mcp.tools,
    }),
  );

  // Resolve the model first (house models ride owner keys; Claude/custom
  // models ride the user's own key). Fails closed with a PRECONDITION_FAILED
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
      ...(incognito && { messageType: "hidden" as const }),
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
      content: systemPrompt,
      ...(isHouse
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
            const added = await takePendingSteers(
              conversationId,
              assistantMessageRow.createdAt,
            ).catch((error: Error) => {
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
            return steerInjections.length > 0
              ? { messages: withInjections(messages, steerInjections) }
              : {};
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
            content: toPrismaJson(assistantParts),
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
              data: { lastPersonalityId: currentPersonalityId ?? "none" },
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

        // Remember the whole turn (what was said, which tools ran and what
        // they touched) in HydraDB, next to the user's knowledge - unless
        // the user told this request not to use memory.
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
          // memory as the room's decision.
          if (conversation.memberIds.length > 0 && !consult) {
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

        const flushSafeMessages = prunedMessages.map((m) =>
          m.role === "user" && typeof m.content === "string"
            ? { ...m, content: m.content.replace(personaSwitchNoteRe, "") }
            : m,
        );

        void runPostResponseTasks({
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
          prunedMessages: flushSafeMessages,
        });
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
