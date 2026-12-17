import { env } from "~/env";
import { selfUrl } from "~/server/clients/self-url";
import { db } from "~/server/clients/db";
import { prepareAgentRun } from "~/server/api/routers/trustclaw/agent/setup";
import { parseAgentError } from "~/server/api/routers/trustclaw/agent/error-parser";
import { isOneTime } from "~/lib/cron-format";
import { stripToolResultEchoes } from "~/server/api/routers/trustclaw/agent/strip-tool-echoes";
import {
  generateSegment,
  type GeneratedSegment,
} from "~/server/api/routers/trustclaw/agent/generate-segment";
import {
  CONTINUE_PROMPT,
  MAX_RUN_SEGMENTS,
  segmentStopConditions,
  type SegmentEnd,
} from "~/server/api/routers/trustclaw/agent/run-segments";
import {
  sendTelegramMessage,
  sendTelegramMessageChunked,
} from "~/server/clients/telegram";
import {
  scheduleNextFire,
  cancelScheduledFire,
  publishSelfPost,
} from "~/server/clients/qstash";
import {
  dispatchCronQueue,
  LAST_CALL_TO_START,
  nextRunAfterMiss,
  nextRunAfterRun,
  refreshQueuedLock,
  type QueuedCronJob,
} from "./dispatch";
import { toPrismaJson } from "~/server/api/routers/trustclaw/agent/context/build-context";
import { SMOKE_BREAK_JOB_KIND } from "~/server/office/smoke-break/job";
import {
  runSmokeBreak,
  type SmokeBreakResult,
} from "~/server/office/smoke-break/run";
import { runSpaceSmokeBreak } from "~/server/office/spaces/smoke-break";
import { SPACE_SMOKE_BREAK_JOB_KIND } from "~/server/office/spaces/smoke-break-job";
import { isTeamJobKind, STANDUP_JOB_KIND } from "~/server/agents/schedule";
import { runStandup, type TeamJobResult } from "~/server/agents/standup/run";
import { runWeeklyReview } from "~/server/agents/review/run";
import {
  HEARTBEAT_JOB_KIND,
  buildHeartbeatPrompt,
  isQuietHeartbeat,
} from "~/server/api/routers/trustclaw/agent/agent-identity";
import { raiseAgentFlag } from "~/server/api/routers/trustclaw/agent/agent-flags";
import {
  AGENT_JOB_RETRIES,
  AUTO_PAUSE_THRESHOLD,
  agentJobFailureFlag,
  planCronFailure,
} from "./retry";
import { runMayHaveChanged } from "./retry-safety";
import { stopIfSwitchedOff } from "./switched-off";

// One scheduled job = one agent run = one CronRun record. Replaces the old
// per-instance batching, where a single poisoned job took down its batchmates
// and there was no per-job success/failure trail.
//
// Long runs are SEGMENTED like the web chat's (agent/run-segments.ts): Vercel
// Hobby hard-kills the function at 300s and a kill skips finalize, so the
// CronRun never closes and the lock sits until it goes stale. Each segment
// stops at the segment budget, persists its work to the Scheduled tasks
// conversation and hands the run to the next invocation
// (/api/cron/trustclaw/continue; in-process on the worker, which has no
// ceiling). The CronRun row stays "running" across segments; finalize and
// Telegram delivery happen once, on the last segment.
//
// Failure posture: never throws. Every exit path releases the job's lock
// (fenced on invocationId) and finalizes the CronRun row.

// Consecutive failures before the job is disabled and the user is told
// (an agent's jobs retry first, see retry.ts).
export { AUTO_PAUSE_THRESHOLD };

const RESULT_SNIPPET_CHARS = 500;

const DEDICATED_CONVERSATION_TITLE = "Scheduled tasks";

// The next segment answers as soon as it has taken over the lock. Bounded so
// a hung request can't eat the time this invocation needs to finalize.
const CONTINUE_REQUEST_TIMEOUT_MS = 20_000;

// How far into an invocation the account's next job may still start in it.
// Vercel allows only a few self-calls in a row, so short jobs share one; a
// later start would leave a job with one long step too little time for it.
const SHARE_INVOCATION_MS = 30_000;

// A chain that ends without finishing is a failed run: it counts toward
// auto-pause, so a job too big to ever complete stops running nightly.
export const CRON_SEGMENT_ERRORS = {
  cap: `Stopped unfinished after ${MAX_RUN_SEGMENTS} rounds of work - the most one run gets. Split the task into smaller scheduled tasks.`,
  stalled:
    "A single step ran past the server's time limit, so the run couldn't make progress.",
  noHistory:
    "The run hit the server's time limit and had no history to continue from.",
  handoffFailed: "The run couldn't continue after a checkpoint.",
} as const;

// A job that can't run at all, with a reason the user should read as is
// (parseAgentError would turn it into a generic "something went wrong").
class CronJobRefusal extends Error {}

// Scheduled tasks share one conversation and can interleave, so a later
// segment is told which task it is continuing.
export function cronContinuePrompt(prompt: string): string {
  return `${CONTINUE_PROMPT}\n\nThe scheduled task you are continuing:\n<scheduled-task>\n${prompt}\n</scheduled-task>`;
}

const jobSelect = {
  id: true,
  instanceId: true,
  kind: true,
  spaceId: true,
  conversationId: true,
  expression: true,
  prompt: true,
  timezone: true,
  enabled: true,
  lockedAt: true,
  lockedBy: true,
  consecutiveFailures: true,
  retryAttempt: true,
  instance: { select: { telegramChatId: true, userId: true } },
} as const;

function loadJob(jobId: string) {
  return db.cronJob.findUnique({ where: { id: jobId }, select: jobSelect });
}

type CronJobRow = NonNullable<Awaited<ReturnType<typeof loadJob>>>;

interface RunSingleCronJobParams {
  jobId: string;
  // Fencing token - must match the lock written by whoever claimed the job.
  invocationId: string;
  trigger: "schedule" | "manual";
  nowOverride?: string;
  // The worker runs every segment in-process instead of handing off over
  // HTTP - it has no duration ceiling, but a run still gets segment budgets
  // and the MAX_RUN_SEGMENTS cap.
  continueInline?: boolean;
  // The occurrence a scheduled claim was for (see dispatch.ts).
  scheduledFor?: string;
  // The account's other claimed jobs: started one by one once this run's
  // chain ends, so one account never runs two jobs at once.
  queue?: QueuedCronJob[];
  // Set when this job shares the invocation of the one before it.
  invocationStartedAt?: number;
  // How many self-calls in a row led to this invocation.
  calls?: number;
}

export async function runSingleCronJob({
  jobId,
  invocationId,
  trigger,
  nowOverride,
  continueInline = false,
  scheduledFor,
  queue = [],
  invocationStartedAt = Date.now(),
  calls = 1,
}: RunSingleCronJobParams): Promise<void> {
  const startNext = () =>
    startNextQueued({
      queue,
      invocationId,
      invocationStartedAt,
      calls,
      // The worker's queue gives every job its own turn.
      mayShare: !continueInline,
    });
  const now = nowOverride ? new Date(nowOverride) : new Date();

  const job = await loadJob(jobId).catch((error) => {
    console.error(`[cron/run] job ${jobId} load failed:`, error);
    return null;
  });
  // Deleted while queued, or claimed by someone else - not ours to run.
  if (job?.lockedBy !== invocationId) {
    await startNext();
    return;
  }
  // A run started by hand goes ahead whatever the switch says. When the switch
  // can't be read, skip this run and leave the job as it is.
  if (trigger === "schedule") {
    const stopped = await stopIfSwitchedOff(job, invocationId).catch(
      () => null,
    );
    if (stopped === null) await releaseLock(job, invocationId);
    if (stopped !== false) {
      await startNext();
      return;
    }
  }
  const run = await db.cronRun
    .create({
      data: {
        jobId: job.id,
        instanceId: job.instanceId,
        status: "running",
        // A scheduled fire while an automatic retry is pending is that retry.
        trigger:
          trigger === "schedule" && job.retryAttempt > 0 ? "retry" : trigger,
      },
      select: { id: true },
    })
    .catch((error) => {
      console.error(`[cron/run] job ${job.id} run row failed:`, error);
      return null;
    });
  if (!run) {
    await releaseLock(job, invocationId);
    await startNext();
    return;
  }

  const ended = await runCronSegment({
    job,
    runId: run.id,
    invocationId,
    now,
    lockedAt: job.lockedAt,
    segment: 1,
    conversationId: null,
    invocationStartedAt,
    continueInline,
    scheduledFor: scheduledFor ? new Date(scheduledFor) : null,
    queue,
    calls,
  });
  if (ended === "ended") await startNext();
}

// A run that never started still frees its job and re-arms its schedule.
async function releaseLock(job: CronJobRow, invocationId: string) {
  await db.cronJob
    .updateMany({
      where: { id: job.id, lockedBy: invocationId },
      data: {
        lockedAt: null,
        lockedBy: null,
        nextRunAt: job.enabled
          ? nextRunAfterMiss(job.expression, job.timezone)
          : null,
      },
    })
    .catch(() => undefined);
}

interface NextQueued {
  queue: QueuedCronJob[];
  invocationId: string;
  invocationStartedAt: number;
  calls: number;
  mayShare: boolean;
}

// The account's next job: in this invocation while it is young, else in one of
// its own, or with the next sweep when the chain is too long. Never throws.
async function startNextQueued({
  queue,
  invocationId,
  invocationStartedAt,
  calls,
  mayShare,
}: NextQueued): Promise<void> {
  const [next, ...rest] = queue;
  if (!next) return;
  if (
    mayShare &&
    calls <= LAST_CALL_TO_START &&
    Date.now() - invocationStartedAt < SHARE_INVOCATION_MS &&
    (await canShareInvocation(next.jobId)) &&
    (await refreshQueuedLock(next.jobId, invocationId))
  ) {
    // It starts the rest itself.
    await runSingleCronJob({
      ...next,
      invocationId,
      trigger: "schedule",
      queue: rest,
      invocationStartedAt,
      calls,
    });
    return;
  }
  // The worker is no link of a chain: its calls start a new one.
  await dispatchCronQueue(queue, invocationId, {
    calls: mayShare ? calls : 0,
  }).catch((error) =>
    console.error("[cron/run] starting the next queued job failed:", error),
  );
}

// The jobs that plan their work around a whole segment get one of their own.
async function canShareInvocation(jobId: string): Promise<boolean> {
  const job = await db.cronJob
    .findUnique({ where: { id: jobId }, select: { kind: true } })
    .catch(() => null);
  return (
    !!job &&
    job.kind !== SMOKE_BREAK_JOB_KIND &&
    job.kind !== SPACE_SMOKE_BREAK_JOB_KIND &&
    !isTeamJobKind(job.kind)
  );
}

interface ContinueCronJobParams {
  jobId: string;
  invocationId: string;
  runId: string;
  now: Date;
  // The stamp /api/cron/trustclaw/continue took the lock over with.
  lockedAt: Date;
  segment: number;
  conversationId: string;
  invocationStartedAt: number;
  scheduledFor?: string;
  queue?: QueuedCronJob[];
  calls?: number;
}

// A later segment of a long run, after /api/cron/trustclaw/continue has taken
// over the job's lock. Never throws (runs in after()).
export async function continueCronJob(p: ContinueCronJobParams): Promise<void> {
  const queue = p.queue ?? [];
  const calls = p.calls ?? p.segment;
  const startNext = () =>
    startNextQueued({
      queue,
      invocationId: p.invocationId,
      invocationStartedAt: p.invocationStartedAt,
      calls,
      mayShare: true,
    });
  const job = await loadJob(p.jobId).catch((error) => {
    console.error(`[cron/run] job ${p.jobId} reload failed:`, error);
    return null;
  });
  if (job?.lockedBy !== p.invocationId) {
    await closeInterruptedRun(p.runId, { inputTokens: 0, outputTokens: 0 });
    await startNext();
    return;
  }
  const ended = await runCronSegment({
    job,
    runId: p.runId,
    invocationId: p.invocationId,
    now: p.now,
    lockedAt: p.lockedAt,
    segment: p.segment,
    conversationId: p.conversationId,
    invocationStartedAt: p.invocationStartedAt,
    continueInline: false,
    scheduledFor: p.scheduledFor ? new Date(p.scheduledFor) : null,
    queue,
    calls,
  });
  if (ended === "ended") await startNext();
}

// Pass a segmented run's lock to its next segment. The lock is re-stamped
// (keeping it fresh past the 10-minute stale reclaim for the whole chain) only
// while the handing-off segment still holds it: a pause, a delete or a stale
// takeover in between ends the chain, and a duplicate handoff loses the race.
// The stamp is the segment's claim, like handOffRun's for the web chat.
export async function handOffCronLock(
  jobId: string,
  invocationId: string,
  fromLockedAt: Date | null,
): Promise<Date | null> {
  const lockedAt = new Date();
  const moved = await db.cronJob.updateMany({
    where: { id: jobId, lockedBy: invocationId, lockedAt: fromLockedAt },
    data: { lockedAt },
  });
  return moved.count === 0 ? null : lockedAt;
}

interface CronSegment {
  job: CronJobRow;
  runId: string;
  invocationId: string;
  now: Date;
  // The lock stamp this segment holds.
  lockedAt: Date | null;
  segment: number;
  // The Scheduled tasks conversation the run writes to, once known.
  conversationId: string | null;
  invocationStartedAt: number;
  continueInline: boolean;
  scheduledFor: Date | null;
  queue: QueuedCronJob[];
  calls: number;
}

export type CronSegmentAction =
  | { kind: "succeed" }
  | { kind: "fail"; error: string }
  | { kind: "continue" };

// What a segment's outcome means for the run: finalize it, or hand it on.
export function decideCronSegmentAction(
  outcome: Pick<GeneratedSegment, "end" | "errorMessage">,
): CronSegmentAction {
  if (outcome.errorMessage !== null) {
    return { kind: "fail", error: outcome.errorMessage };
  }
  const end: SegmentEnd = outcome.end;
  if (end.kind === "done") return { kind: "succeed" };
  if (end.kind === "continue") return { kind: "continue" };
  return { kind: "fail", error: CRON_SEGMENT_ERRORS[end.kind] };
}

// "handed-off" when a later segment (another invocation) owns the run now;
// "ended" when the run is settled and the account's next job can start.
async function runCronSegment(s: CronSegment): Promise<"ended" | "handed-off"> {
  const { job } = s;
  const ctx: FinalizeContext = {
    job,
    runId: s.runId,
    invocationId: s.invocationId,
    now: s.now,
    scheduledFor: s.scheduledFor,
  };

  // The smoke break is not an agent run: it is its own multi-model session
  // that finishes within one segment, so it takes the job's lock and run
  // row and settles them here.
  if (job.kind === SMOKE_BREAK_JOB_KIND) {
    await runSmokeBreakJob(ctx, () =>
      runSmokeBreak({
        instanceId: job.instanceId,
        trigger: "schedule",
        deadlineAt: s.invocationStartedAt + SMOKE_BREAK_BUDGET_MS,
      }),
    );
    return "ended";
  }
  if (job.kind === SPACE_SMOKE_BREAK_JOB_KIND) {
    const spaceId = job.spaceId;
    await runSmokeBreakJob(ctx, () =>
      spaceId
        ? runSpaceSmokeBreak({
            spaceId,
            trigger: "schedule",
            deadlineAt: s.invocationStartedAt + SMOKE_BREAK_BUDGET_MS,
          })
        : Promise.reject(new Error("This job has no space")),
    );
    return "ended";
  }
  // The standup and the weekly review drive their own bounded per-agent
  // runs (src/server/agents/) inside one segment, like the smoke break.
  if (isTeamJobKind(job.kind)) {
    const deadlineAt = s.invocationStartedAt + TEAM_JOB_BUDGET_MS;
    await runTeamJob(ctx, () =>
      job.kind === STANDUP_JOB_KIND
        ? runStandup({ instanceId: job.instanceId, deadlineAt })
        : runWeeklyReview({ instanceId: job.instanceId, deadlineAt }),
    );
    return "ended";
  }

  let outcome: GeneratedSegment;
  let conversationId: string;
  let assistantMessageId: string | null = null;
  let closeMcp: () => Promise<void> = () => Promise.resolve();
  try {
    const heartbeat = job.kind === HEARTBEAT_JOB_KIND;
    const agentThread = job.conversationId
      ? await db.conversation.findFirst({
          where: { id: job.conversationId, instanceId: job.instanceId },
          select: {
            id: true,
            title: true,
            agentRole: true,
            agentInstructions: true,
            deletedAt: true,
          },
        })
      : null;
    if (job.conversationId && !agentThread) {
      throw new CronJobRefusal("This task's agent no longer exists.");
    }
    // Its jobs were paused with it; one turned back on by hand can't run in
    // a thread nobody can open.
    if (agentThread?.deletedAt) {
      throw new CronJobRefusal(
        "This task's agent was deleted. Restore the agent, or move the task to another one.",
      );
    }
    // An agent's task runs in the agent's own thread; its heartbeat is a
    // hidden prompt there, with every write held.
    const openFlags =
      heartbeat && agentThread
        ? await db.agentFlag.findMany({
            where: { conversationId: agentThread.id, resolvedAt: null },
            select: { title: true },
            orderBy: { createdAt: "desc" },
            take: 20,
          })
        : [];
    const taskPrompt =
      heartbeat && agentThread
        ? buildHeartbeatPrompt({
            name: agentThread.title,
            role: agentThread.agentRole,
            instructions: agentThread.agentInstructions,
            openFlags: openFlags.map((flag) => flag.title),
          })
        : `<scheduled-task>\n${job.prompt}\n</scheduled-task>`;
    const prepareResult = await prepareAgentRun({
      instanceId: job.instanceId,
      source: "cron",
      heartbeat,
      // Only this run's own turns: the shared conversation holds every past
      // run, and loading it all cost about a million tokens per step.
      historySince: new Date(s.now.getTime() - 60_000),
      ...(agentThread
        ? { conversationId: agentThread.id }
        : { dedicatedConversationTitle: DEDICATED_CONVERSATION_TITLE }),
      stopWhen: segmentStopConditions(s.invocationStartedAt),
      invocationStartedAt: s.invocationStartedAt,
      ...(s.segment === 1
        ? {
            userMessage: taskPrompt,
            ...(heartbeat
              ? {
                  userMessageType: "hidden" as const,
                  recallQuery:
                    agentThread?.agentInstructions ?? agentThread?.title,
                }
              : // The task, not the tags around it.
                { recallQuery: job.prompt }),
          }
        : {
            userMessage: cronContinuePrompt(job.prompt),
            userMessageType: "hidden" as const,
            // Recall and skill selection should match the task, not the
            // hidden continuation prompt.
            recallQuery: job.prompt,
            ...(s.conversationId && !agentThread
              ? { conversationId: s.conversationId }
              : {}),
          }),
    });
    const { agent, messages, canResume } = prepareResult.result;
    assistantMessageId = prepareResult.result.assistantMessageId;
    conversationId = prepareResult.result.conversationId;
    closeMcp = prepareResult.result.closeMcp;

    outcome = await generateSegment({
      agent,
      messages,
      assistantMessageId,
      canResume,
      segment: s.segment,
      invocationStartedAt: s.invocationStartedAt,
      abortController: new AbortController(),
      logPrefix: `[cron/run] job ${job.id}`,
    });
  } catch (error) {
    console.error(`[cron/run] job ${job.id} failed:`, error);
    const refused = error instanceof CronJobRefusal;
    const message = refused ? error.message : parseAgentError(error);
    if (job.kind === HEARTBEAT_JOB_KIND) {
      await hideReply(assistantMessageId);
    } else if (assistantMessageId) {
      await fillEmptyReply(assistantMessageId, message);
    } else if (!refused) {
      await postFailure(job, message);
    }
    await settleFailure(ctx, message, noTokens);
    return "ended";
  } finally {
    // Aborts and zero-step provider errors never reach onFinish's
    // mcp.close - idempotent, so double-close on the happy path is fine.
    await closeMcp().catch(() => undefined);
  }

  const tokens = {
    inputTokens: outcome.inputTokens,
    outputTokens: outcome.outputTokens,
  };
  const action = decideCronSegmentAction(outcome);

  if (action.kind === "fail") {
    // Say why in the Scheduled tasks chat too - an empty reply row is hidden
    // there, so a failed run otherwise looked like it never happened. A
    // heartbeat's prompt is hidden, so its error would stand there alone:
    // Activity and the agent's flag carry it instead.
    if (job.kind === HEARTBEAT_JOB_KIND) await hideReply(assistantMessageId);
    else await fillEmptyReply(assistantMessageId, action.error);
    await settleFailure(ctx, action.error, tokens);
    return "ended";
  }

  if (action.kind === "succeed") {
    const text = stripToolResultEchoes(outcome.text);
    try {
      await finalizeSuccess({ ...ctx, resultText: text, ...tokens });
    } catch (error) {
      console.error(`[cron/run] job ${job.id} finalize failed:`, error);
      await settleFailure(ctx, parseAgentError(error), noTokens);
      return "ended";
    }
    // A heartbeat that found nothing leaves no trace in the thread, and a
    // heartbeat never goes to Telegram: it reaches the user through flags.
    if (job.kind === HEARTBEAT_JOB_KIND) {
      if (isQuietHeartbeat(text)) await hideReply(assistantMessageId);
      return "ended";
    }
    if (job.instance.telegramChatId && text) {
      await sendTelegramMessageChunked(job.instance.telegramChatId, text).catch(
        (error) => console.error("[cron/run] telegram delivery failed:", error),
      );
    }
    return "ended";
  }

  await recordSegmentTokens(s.runId, tokens);
  const next = { ...s, conversationId };

  if (s.continueInline) {
    const lockedAt = await handOffCronLock(
      job.id,
      s.invocationId,
      s.lockedAt,
    ).catch(() => null);
    if (!lockedAt) {
      await closeInterruptedRun(s.runId, noTokens);
      return "ended";
    }
    return runCronSegment({
      ...next,
      lockedAt,
      segment: s.segment + 1,
      invocationStartedAt: Date.now(),
    });
  }

  const handoff = await requestCronContinuation(next);
  if (handoff === "lost") {
    await closeInterruptedRun(s.runId, noTokens);
  } else if (handoff === "failed") {
    if (job.kind === HEARTBEAT_JOB_KIND) await hideReply(assistantMessageId);
    else {
      await appendReplyNotice(
        assistantMessageId,
        CRON_SEGMENT_ERRORS.handoffFailed,
      );
    }
    await settleFailure(ctx, CRON_SEGMENT_ERRORS.handoffFailed, noTokens);
  } else {
    return "handed-off";
  }
  return "ended";
}

// The reply row of a run that failed before it said anything. Best-effort:
// the run row already carries the error.
async function fillEmptyReply(
  messageId: string | null,
  text: string,
): Promise<void> {
  if (!messageId) return;
  try {
    await db.message.updateMany({
      where: { id: messageId, content: { equals: [] } },
      data: { content: [{ type: "text", text }] },
    });
  } catch (error) {
    console.error(`[cron/run] reply ${messageId} not updated:`, error);
  }
}

// Takes a heartbeat's reply out of the agent's thread.
async function hideReply(messageId: string | null): Promise<void> {
  if (!messageId) return;
  await db.message
    .updateMany({
      where: { id: messageId },
      data: { messageType: "hidden" },
    })
    .catch((error) =>
      console.error(`[cron/run] reply ${messageId} not hidden:`, error),
    );
}

// A run that stopped before it had a reply row (no AI key) left its task in
// the chat with no answer. Best-effort, like fillEmptyReply.
async function postFailure(job: CronJobRow, text: string): Promise<void> {
  try {
    const conversationId =
      job.conversationId ??
      (
        await db.conversation.findFirst({
          where: {
            instanceId: job.instanceId,
            title: DEDICATED_CONVERSATION_TITLE,
          },
          orderBy: { createdAt: "asc" },
          select: { id: true },
        })
      )?.id;
    if (!conversationId) return;
    await db.message.create({
      data: {
        instanceId: job.instanceId,
        conversationId,
        role: "assistant",
        content: [{ type: "text", text }],
        source: "cron",
      },
    });
  } catch (error) {
    console.error(`[cron/run] job ${job.id}'s failure not posted:`, error);
  }
}

async function appendReplyNotice(
  messageId: string | null,
  text: string,
): Promise<void> {
  if (!messageId) return;
  try {
    const row = await db.message.findUnique({
      where: { id: messageId },
      select: { content: true },
    });
    if (!row) return;
    const parts = Array.isArray(row.content) ? row.content : [];
    await db.message.update({
      where: { id: messageId },
      data: { content: toPrismaJson([...parts, { type: "text", text }]) },
    });
  } catch (error) {
    console.error(`[cron/run] reply ${messageId} not updated:`, error);
  }
}

type Handoff = "handed-off" | "lost" | "failed";

async function requestCronContinuation(
  s: CronSegment & { conversationId: string },
): Promise<Handoff> {
  const body = {
    jobId: s.job.id,
    invocationId: s.invocationId,
    runId: s.runId,
    conversationId: s.conversationId,
    lockedAt: s.lockedAt?.toISOString() ?? null,
    now: s.now.toISOString(),
    segment: s.segment + 1,
    ...(s.scheduledFor ? { scheduledFor: s.scheduledFor.toISOString() } : {}),
    queue: s.queue,
    calls: s.calls + 1,
  };
  // Through QStash when it is on: a direct self-call per segment forms one
  // invocation chain that Vercel ends with 508 after a few hops. The continue
  // route re-stamps the lock from this segment's stamp, so a stale delivery
  // is refused.
  if (
    await publishSelfPost({
      path: "/api/cron/trustclaw/continue",
      // A delivery from QStash starts a new chain.
      body: { ...body, calls: 1 },
      deduplicationId: `cron:${s.runId}:${body.segment}`,
    })
  ) {
    return "handed-off";
  }
  try {
    const res = await fetch(selfUrl("/api/cron/trustclaw/continue"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${env.CRON_SECRET}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(CONTINUE_REQUEST_TIMEOUT_MS),
    });
    if (res.status === 202) return "handed-off";
    // 409: the lock was no longer this segment's to hand off.
    if (res.status === 409) return "lost";
    console.error(
      `[cron/run] continuation for job ${s.job.id} refused: ${res.status}`,
    );
  } catch (error) {
    console.error(
      `[cron/run] continuation for job ${s.job.id} failed:`,
      error instanceof Error ? error.message : error,
    );
  }
  // A timed-out request may still have landed: if the lock was re-stamped
  // under this invocation, the next segment owns the run.
  const row = await db.cronJob
    .findUnique({
      where: { id: s.job.id },
      select: { lockedAt: true, lockedBy: true },
    })
    .catch(() => null);
  if (row?.lockedBy !== s.invocationId) return "lost";
  return row.lockedAt?.getTime() !== s.lockedAt?.getTime()
    ? "handed-off"
    : "failed";
}

interface SegmentTokens {
  inputTokens: number;
  outputTokens: number;
}

const noTokens: SegmentTokens = { inputTokens: 0, outputTokens: 0 };

// Leave room under the segment's hard deadline for the judge and the email.
const SMOKE_BREAK_BUDGET_MS = 230_000;

async function runSmokeBreakJob(
  ctx: FinalizeContext,
  run: () => Promise<SmokeBreakResult>,
): Promise<void> {
  try {
    const result = await run();
    const note = result.emailError
      ? ` Email not sent: ${result.emailError}`
      : result.emailSentAt
        ? " Emailed."
        : "";
    await finalizeSuccess({
      ...ctx,
      resultText: `${result.summary}${note}`,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
    });
  } catch (error) {
    console.error(`[cron/run] smoke break ${ctx.job.id} failed:`, error);
    await settleFailure(
      ctx,
      error instanceof Error ? error.message : String(error),
      noTokens,
    );
  }
}

// Same room under the hard deadline as the smoke break.
const TEAM_JOB_BUDGET_MS = 230_000;

async function runTeamJob(
  ctx: FinalizeContext,
  run: () => Promise<TeamJobResult>,
): Promise<void> {
  try {
    const result = await run();
    await finalizeSuccess({
      ...ctx,
      resultText: result.summary,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
    });
  } catch (error) {
    console.error(`[cron/run] team job ${ctx.job.id} failed:`, error);
    await settleFailure(
      ctx,
      error instanceof Error ? error.message : String(error),
      noTokens,
    );
  }
}

// A run's tokens accumulate across its segments.
async function recordSegmentTokens(
  runId: string,
  tokens: SegmentTokens,
): Promise<void> {
  await db.cronRun
    .update({
      where: { id: runId },
      data: {
        inputTokens: { increment: tokens.inputTokens },
        outputTokens: { increment: tokens.outputTokens },
      },
    })
    .catch(() => undefined);
}

// The chain lost its lock mid-run (job paused, deleted or reclaimed): close
// the run row and leave the job to whoever holds it now.
async function closeInterruptedRun(
  runId: string,
  tokens: SegmentTokens,
): Promise<void> {
  await db.cronRun
    .updateMany({
      where: { id: runId, status: "running" },
      data: {
        status: "failed",
        finishedAt: new Date(),
        error: "Stopped mid-run: the task was paused, deleted or taken over.",
        inputTokens: { increment: tokens.inputTokens },
        outputTokens: { increment: tokens.outputTokens },
      },
    })
    .catch((error) =>
      console.error(`[cron/run] closing run ${runId} failed:`, error),
    );
}

async function settleFailure(
  ctx: FinalizeContext,
  error: string,
  tokens: SegmentTokens,
): Promise<void> {
  await finalizeFailure({ ...ctx, error, ...tokens }).catch((finalizeError) =>
    // A failed release leaves the job locked until the ~10-min stale-lock
    // reclaim. Log the id so a stuck schedule is diagnosable.
    console.error(
      `[cron/run] finalize failed for job ${ctx.job.id} (manual unlock may be needed)`,
      finalizeError,
    ),
  );
}

interface FinalizeContext {
  job: {
    id: string;
    instanceId: string;
    kind: string;
    // The agent the job belongs to: it retries, and failures are flagged
    // to the user under that agent.
    conversationId: string | null;
    prompt: string;
    expression: string;
    timezone: string;
    // Enabled state at run start. Manual runs on a paused job must not
    // re-arm the schedule or re-send the auto-pause notice.
    enabled: boolean;
    consecutiveFailures: number;
    retryAttempt: number;
    instance: { telegramChatId: string | null };
  };
  runId: string;
  invocationId: string;
  now: Date;
  // The occurrence a scheduled claim was for; the next fire comes after it.
  scheduledFor: Date | null;
}

// The job on the schedule it has now. The run itself, or the user while it
// ran, may have given a one-time task a new time: settled on the old one it
// would be switched off and never run.
async function onCurrentSchedule(
  job: FinalizeContext["job"],
): Promise<FinalizeContext["job"]> {
  const now = await db.cronJob
    .findUnique({
      where: { id: job.id },
      select: { expression: true, timezone: true },
    })
    .catch(() => null);
  return now
    ? { ...job, expression: now.expression, timezone: now.timezone }
    : job;
}

async function finalizeSuccess({
  job: claimed,
  runId,
  invocationId,
  now,
  scheduledFor,
  resultText,
  inputTokens,
  outputTokens,
}: FinalizeContext &
  SegmentTokens & {
    resultText: string;
  }): Promise<void> {
  const job = await onCurrentSchedule(claimed);
  // A paused job stays paused: no next fire, nextRunAt stays null.
  const nextRunAt = job.enabled
    ? nextRunAfterRun(job.expression, job.timezone, scheduledFor)
    : null;

  await db.$transaction([
    db.cronRun.update({
      where: { id: runId },
      data: {
        status: "succeeded",
        finishedAt: new Date(),
        resultText: resultText.slice(0, RESULT_SNIPPET_CHARS) || null,
        inputTokens: { increment: inputTokens },
        outputTokens: { increment: outputTokens },
      },
    }),
    // Fenced release: only OUR lock gets cleared, so a stale run that was
    // reclaimed can't stomp its successor's state.
    db.cronJob.updateMany({
      where: { id: job.id, lockedBy: invocationId },
      data: {
        lastRunAt: now,
        nextRunAt,
        lockedAt: null,
        lockedBy: null,
        lastError: null,
        consecutiveFailures: 0,
        retryAttempt: 0,
        // A one-time task has had its turn.
        ...(job.enabled && isSpent(job, nextRunAt) ? { enabled: false } : {}),
      },
    }),
  ]);

  if (job.enabled) {
    await scheduleNextFire(job.id, nextRunAt);
  }
}

// Whether a one-time task has no turn left once this run is over.
function isSpent(
  job: { expression: string },
  nextRunAt: Date | null,
): boolean {
  return !nextRunAt && isOneTime(job.expression);
}

// Manual runs (Run now, Check now) never retry: the user is watching.
async function isManualRun(runId: string): Promise<boolean> {
  try {
    const run = await db.cronRun.findUnique({
      where: { id: runId },
      select: { trigger: true },
    });
    return run?.trigger === "manual";
  } catch {
    return false;
  }
}

async function finalizeFailure({
  job: claimed,
  runId,
  invocationId,
  now,
  scheduledFor,
  error,
  inputTokens,
  outputTokens,
}: FinalizeContext & SegmentTokens & { error: string }): Promise<void> {
  const job = await onCurrentSchedule(claimed);
  const agentJob = !!job.conversationId;
  // Only looked up when a retry is possible at all.
  const mayRetry =
    agentJob &&
    job.enabled &&
    job.retryAttempt < AGENT_JOB_RETRIES &&
    !(await isManualRun(runId));
  // A run that already sent or changed something is never repeated: the
  // retry would start from scratch and send it again.
  const changedSomething =
    mayRetry && job.conversationId
      ? await runMayHaveChanged({
          conversationId: job.conversationId,
          instanceId: job.instanceId,
          since: new Date(now.getTime() - 60_000),
        })
      : false;
  const plan = planCronFailure({
    enabled: job.enabled,
    consecutiveFailures: job.consecutiveFailures,
    retryAttempt: job.retryAttempt,
    retryable: mayRetry && !changedSomething,
    now: new Date(),
  });
  const closeRun = db.cronRun.update({
    where: { id: runId },
    data: {
      status: "failed",
      finishedAt: new Date(),
      error: error.slice(0, 1000),
      inputTokens: { increment: inputTokens },
      outputTokens: { increment: outputTokens },
    },
  });

  // An agent's job tries again in a few minutes; the failure streak and
  // auto-pause wait until its retries run out. The sweep is the backstop
  // when QStash is off.
  if (plan.kind === "retry") {
    await db.$transaction([
      closeRun,
      db.cronJob.updateMany({
        where: { id: job.id, lockedBy: invocationId },
        data: {
          lastRunAt: now,
          nextRunAt: plan.retryAt,
          lockedAt: null,
          lockedBy: null,
          lastError: error.slice(0, 1000),
          retryAttempt: plan.retryAttempt,
        },
      }),
    ]);
    await scheduleNextFire(job.id, plan.retryAt);
    return;
  }

  const { autoPause } = plan;
  const nextRunAt =
    job.enabled && !autoPause
      ? nextRunAfterRun(job.expression, job.timezone, scheduledFor)
      : null;
  const spent = job.enabled && !autoPause && isSpent(job, nextRunAt);

  await db.$transaction([
    closeRun,
    db.cronJob.updateMany({
      where: { id: job.id, lockedBy: invocationId },
      data: {
        lastRunAt: now,
        nextRunAt,
        lockedAt: null,
        lockedBy: null,
        lastError: error.slice(0, 1000),
        consecutiveFailures: plan.consecutiveFailures,
        retryAttempt: 0,
        ...(autoPause || spent ? { enabled: false } : {}),
      },
    }),
  ]);

  if (autoPause) {
    await cancelScheduledFire(job.id).catch(() => undefined);
    if (job.instance.telegramChatId) {
      await sendTelegramMessage(
        job.instance.telegramChatId,
        `A scheduled task failed ${AUTO_PAUSE_THRESHOLD} times in a row and has been paused. Last error: ${error.slice(0, 300)}\n\n${job.kind === HEARTBEAT_JOB_KIND ? "Fix the cause, then turn the heartbeat back on in Agent setup." : "Fix it in Settings > Scheduled tasks and flip it back on."}`,
      ).catch(() => undefined);
    }
  } else if (job.enabled) {
    await scheduleNextFire(job.id, nextRunAt);
  }

  if (agentJob) {
    await flagAgentJobFailure(job, {
      error,
      retried: plan.retried,
      autoPaused: autoPause,
      notRetried: changedSomething,
      spent,
    });
  }
}

// The agent tells the user in "Needs you" when its job still failed after
// its retries, or was paused. Best-effort: never fails the finalize, and a
// deleted agent's inbox is left alone.
async function flagAgentJobFailure(
  job: FinalizeContext["job"],
  outcome: {
    error: string;
    retried: number;
    autoPaused: boolean;
    notRetried: boolean;
    spent: boolean;
  },
): Promise<void> {
  if (!job.conversationId) return;
  try {
    const agent = await db.conversation.findFirst({
      where: {
        id: job.conversationId,
        instanceId: job.instanceId,
        deletedAt: null,
      },
      select: { id: true },
    });
    if (!agent) return;
    const failure = {
      heartbeat: job.kind === HEARTBEAT_JOB_KIND,
      prompt: job.prompt,
      ...outcome,
    };
    const flag = agentJobFailureFlag(failure);
    // The pause replaces the item the first failure left open, which says the
    // job runs again.
    if (outcome.autoPaused) {
      const { title } = agentJobFailureFlag({ ...failure, autoPaused: false });
      await db.agentFlag.updateMany({
        where: { conversationId: agent.id, title, resolvedAt: null },
        data: { resolvedAt: new Date() },
      });
    }
    await raiseAgentFlag({
      instanceId: job.instanceId,
      conversationId: agent.id,
      ...flag,
    });
  } catch (error) {
    console.error(
      `[cron/run] flagging job ${job.id}'s failure failed:`,
      error instanceof Error ? error.message : error,
    );
  }
}
