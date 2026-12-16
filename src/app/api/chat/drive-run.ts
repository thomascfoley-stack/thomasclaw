import type { FinishReason, ToolLoopAgent } from "ai";
import { env } from "~/env";
import { db } from "~/server/clients/db";
import { selfUrl } from "~/server/clients/self-url";
import { publishSelfPost } from "~/server/clients/qstash";
import { parseAgentError } from "~/server/api/routers/trustclaw/agent/error-parser";
import {
  isRunStopMarked,
  markRunEnded,
  releaseLocalController,
  tryClaimRun,
} from "~/server/api/routers/trustclaw/agent/run-registry";
import { settleLastRequest } from "~/server/api/routers/trustclaw/agent/last-request";
import { hasPendingSteers } from "~/server/api/routers/trustclaw/agent/steer";
import {
  decideSegmentEnd,
  MAX_RUN_SEGMENTS,
  SEGMENT_HARD_MS,
  SEGMENT_NOTICES,
} from "~/server/api/routers/trustclaw/agent/run-segments";
import {
  clearRunAbortRequest,
  clearStreamingMessage,
  isRedisConfigured,
  isRunAbortRequested,
} from "~/server/clients/redis";
import { stripToolResultEchoes } from "~/server/api/routers/trustclaw/agent/strip-tool-echoes";
import {
  INTERRUPTED_TOOL_ERROR,
  persistedToolOutput,
  settleToolError,
  toolErrorText,
} from "~/server/api/routers/trustclaw/agent/step-parts";
import { withNotice } from "~/server/api/routers/trustclaw/agent/reply-notice";
import {
  REFUSED_MARK,
  wasRequestRefused,
} from "~/server/api/routers/trustclaw/agent/context/attachments";
import {
  toPlainRecordSafe,
  toPrismaJson,
} from "~/server/api/routers/trustclaw/agent/context/build-context";

type RunStream = Awaited<ReturnType<ToolLoopAgent["stream"]>>;

// The next segment answers as soon as it has taken over the claim; its agent
// work runs in after(). Bounded so a hung request can't eat the time this
// invocation needs to wind down.
const CONTINUE_REQUEST_TIMEOUT_MS = 20_000;

// How often a run checks whether a stop was requested from another instance.
const STOP_POLL_MS = 1_500;

interface DriveRunSegmentParams {
  result: RunStream;
  runController: AbortController;
  instanceId: string;
  conversationId: string;
  claimedAt: Date;
  // The segment this one took over from. A stop that read that claim just
  // before the handoff still has to land here.
  previousClaimedAt: Date | null;
  streamId: string;
  assistantMessageId: string;
  canResume: boolean;
  closeMcp: () => Promise<void>;
  segment: number;
  invocationStartedAt: number;
}

type Handoff = "handed-off" | "stopped" | "failed";

// Drive one segment of a run to completion independently of any viewer, then
// settle its pre-created assistant row: onFinish fills it on success; on
// failure it becomes a visible error bubble (silent no-reply failures are
// worse than ugly ones) under whatever had streamed; on stop or a budget cut
// the partial streamed so far is persisted. A segment cut by its time budget
// mid-task hands the run to the next segment instead of releasing it (see
// run-segments.ts).
export async function driveRunSegment(p: DriveRunSegmentParams): Promise<void> {
  let runError: unknown = null;
  let finishReason: FinishReason | null = null;
  let completedSteps = 0;
  let budgetExpired = false;
  // Everything streamed so far, in persisted-message shape. On abort or
  // failure this is the ground truth for the partial reply: the in-flight
  // step's text never reaches onFinish.
  const partialToolParts: Array<Record<string, unknown>> = [];
  const toolPartByCallId = new Map<string, Record<string, unknown>>();
  let partialText = "";
  const watchedClaims = p.previousClaimedAt
    ? [p.claimedAt, p.previousClaimedAt]
    : [p.claimedAt];
  // Stop must reach runs on other serverless instances: /api/chat/stop marks
  // this run's claim in the DB (and sets a Redis flag when Redis is
  // configured) - it can't touch this process's AbortController - and this
  // poller turns either into a local abort. Only a stop naming this run's
  // claims counts. The stop route holds its response until the run winds
  // down, so this interval is most of the stop button's latency.
  const abortPoll = setInterval(() => {
    stopRequested(p.conversationId, watchedClaims)
      .then((requested) => {
        if (requested) p.runController.abort();
      })
      .catch(() => undefined);
  }, STOP_POLL_MS);
  // A step still running this close to the platform kill is cut, so there's
  // time left to persist and hand off.
  const hardDeadline = setTimeout(
    () => {
      if (p.runController.signal.aborted) return;
      budgetExpired = true;
      p.runController.abort();
    },
    Math.max(0, p.invocationStartedAt + SEGMENT_HARD_MS - Date.now()),
  );
  try {
    // Read provider errors directly off the source stream (they arrive as
    // 'error' PARTS, which consumeStream's onError does not surface).
    for await (const part of p.result.fullStream) {
      switch (part.type) {
        case "text-start":
          if (partialText) partialText += "\n\n";
          break;
        case "text-delta":
          partialText += part.text;
          break;
        case "tool-call": {
          const toolPart: Record<string, unknown> = {
            type: "dynamic-tool",
            toolCallId: part.toolCallId,
            toolName: part.toolName,
            state: "input-available",
            input: toPlainRecordSafe(part.input),
            output: {},
          };
          partialToolParts.push(toolPart);
          toolPartByCallId.set(part.toolCallId, toolPart);
          break;
        }
        case "tool-result": {
          const toolPart = toolPartByCallId.get(part.toolCallId);
          if (toolPart) {
            toolPart.state = "output-available";
            toolPart.output = persistedToolOutput(part.output);
          }
          break;
        }
        case "tool-error": {
          const toolPart = toolPartByCallId.get(part.toolCallId);
          if (toolPart) settleToolError(toolPart, toolErrorText(part.error));
          break;
        }
        case "finish-step":
          completedSteps++;
          break;
        case "finish":
          finishReason = part.finishReason;
          // One unreadable chunk on the way doesn't fail a reply that went on
          // to its end.
          if (finishReason === "stop") runError = null;
          break;
        case "error":
          runError = part.error ?? part;
          break;
        default:
          break;
      }
    }
  } catch (error) {
    runError = error;
  } finally {
    clearInterval(abortPoll);
    clearTimeout(hardDeadline);
  }

  const aborted = p.runController.signal.aborted;
  const userStopped = aborted && !budgetExpired;
  const emptyRow = { id: p.assistantMessageId, content: { equals: [] } };
  const text = stripToolResultEchoes(partialText).trim();
  if (aborted || runError) {
    // A call still in flight when the run was cut never returns: saved as
    // running it would spin in the chat forever.
    for (const toolPart of partialToolParts) {
      if (toolPart.state === "input-available") {
        settleToolError(toolPart, INTERRUPTED_TOOL_ERROR);
      }
    }
  }
  const partialParts: Array<Record<string, unknown>> = [
    ...partialToolParts,
    ...(text ? [{ type: "text", text }] : []),
  ];
  if (aborted) {
    if (partialParts.length > 0) {
      // The empty-row filter makes this a no-op if onFinish already settled
      // the row with the completed steps.
      await db.message
        .updateMany({
          where: emptyRow,
          data: { content: toPrismaJson(partialParts) },
        })
        .catch(() => undefined);
    } else if (userStopped) {
      // Stopped before anything streamed - nothing to keep.
      await db.message.deleteMany({ where: emptyRow }).catch(() => undefined);
    }
  } else if (runError) {
    // Whatever the row holds: when a tool had finished before the failure,
    // onFinish filled it with the completed steps alone, and without the error
    // it read as a reply that just ends, with no way to try again. The partial
    // covers those steps too.
    const reason = parseAgentError(runError);
    await db.message
      .updateMany({
        where: { id: p.assistantMessageId },
        data: {
          content: toPrismaJson(
            withNotice(
              partialParts,
              text ? `The reply was cut off here. ${reason}` : reason,
              wasRequestRefused(runError) ? REFUSED_MARK : {},
            ),
          ),
        },
      })
      .catch(() => undefined);
  } else {
    // A still-empty row means the run produced nothing.
    await db.message
      .updateMany({
        where: emptyRow,
        data: {
          content: [
            {
              type: "text",
              text: "The model didn't return a response. Please try again.",
            },
          ],
        },
      })
      .catch(() => undefined);
  }
  // Abort and zero-step failures never reach onFinish's mcp.close -
  // idempotent, so double-close on the happy path is fine.
  await p.closeMcp().catch(() => undefined);
  // Compare-and-delete: never clobber the next segment's pointer.
  await clearStreamingMessage(p.instanceId, p.conversationId, p.streamId).catch(
    () => undefined,
  );

  const end = decideSegmentEnd({
    userStopped,
    budgetExpired,
    hadError: runError !== null,
    finishReason,
    completedSteps,
    segment: p.segment,
    canResume: p.canResume,
  });
  // A reply that finished while the user was still adding to the task isn't
  // the end of it: carry on for another segment so the addition is answered.
  const mayCarryOn =
    end.kind === "done" &&
    !userStopped &&
    runError === null &&
    p.canResume &&
    p.segment < MAX_RUN_SEGMENTS;
  const steerPending =
    mayCarryOn && (await hasPendingSteers(p.conversationId).catch(() => false));
  if (
    (end.kind === "continue" || steerPending) &&
    !(await stopRequested(p.conversationId, watchedClaims).catch(() => false))
  ) {
    const handoff = await requestContinuation(p, steerPending);
    if (handoff === "handed-off") {
      // The next segment owns the claim now.
      releaseLocalController(p.conversationId, p.runController);
      return;
    }
    if (handoff === "stopped") {
      // A stop beat the handoff: release whatever is left of this claim
      // (its stop marker) so the chat doesn't read as busy until it goes
      // stale. Conditional, so a claim that moved on is untouched.
      releaseLocalController(p.conversationId, p.runController);
      await clearRunAbortRequest(p.conversationId).catch(() => undefined);
      await markRunEnded(p.conversationId, p.claimedAt);
      await settleUnanswered(p.conversationId);
      return;
    }
    await appendNotice(p.assistantMessageId, SEGMENT_NOTICES.handoffFailed);
  } else if (end.kind !== "done" && end.kind !== "continue") {
    await appendNotice(p.assistantMessageId, SEGMENT_NOTICES[end.kind]);
  }
  await clearRunAbortRequest(p.conversationId).catch(() => undefined);
  await markRunEnded(p.conversationId, p.claimedAt);

  // An addition accepted in the instant between the check above and the
  // claim's release would otherwise sit unanswered: the endpoint only
  // accepts one while the claim is held, so anything pending now arrived in
  // that gap. Take the run back and answer it.
  if (
    mayCarryOn &&
    !steerPending &&
    (await hasPendingSteers(p.conversationId).catch(() => false))
  ) {
    const claim = await tryClaimRun(p.conversationId).catch(() => null);
    if (claim) {
      const handoff = await requestContinuation(
        { ...p, claimedAt: claim.claimedAt, runController: claim.controller },
        true,
      );
      releaseLocalController(p.conversationId, claim.controller);
      if (handoff === "handed-off") return;
      await markRunEnded(p.conversationId, claim.claimedAt);
    }
  }
  await settleUnanswered(p.conversationId);
}

// The run is over and nothing answers what was added last, but "don't save
// this" still counts, also when nothing more is ever written here.
async function settleUnanswered(conversationId: string): Promise<void> {
  await settleLastRequest(conversationId, new Date()).catch((error: Error) =>
    console.error(`[chat] settling additions failed: ${error.message}`),
  );
}

async function stopRequested(
  conversationId: string,
  claims: Date[],
): Promise<boolean> {
  if (
    isRedisConfigured() &&
    (await isRunAbortRequested(conversationId, claims))
  )
    return true;
  return isRunStopMarked(conversationId, claims);
}

async function requestContinuation(
  p: DriveRunSegmentParams,
  steer = false,
): Promise<Handoff> {
  const body = {
    conversationId: p.conversationId,
    instanceId: p.instanceId,
    claimedAt: p.claimedAt.toISOString(),
    segment: p.segment + 1,
    ...(steer ? { steer: true } : {}),
  };
  // Through QStash when it is on, so the segments don't form one chain of
  // self-invocations (Vercel ends those with 508 after a few hops). The
  // continue route still checks the claim, so a stale delivery is a no-op.
  if (
    await publishSelfPost({
      path: "/api/chat/continue",
      body,
      deduplicationId: `chat:${p.conversationId}:${p.claimedAt.getTime()}:${body.segment}`,
    })
  ) {
    return "handed-off";
  }
  try {
    const res = await fetch(selfUrl("/api/chat/continue"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${env.CRON_SECRET}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(CONTINUE_REQUEST_TIMEOUT_MS),
    });
    if (res.status === 202) return "handed-off";
    // 200: a stop landed during the handoff and the next segment released
    // the claim. 409: the claim was no longer ours to hand off.
    if (res.status === 200 || res.status === 409) return "stopped";
    console.error(
      `[chat] continuation for ${p.conversationId} refused: ${res.status}`,
    );
  } catch (error) {
    console.error(
      `[chat] continuation for ${p.conversationId} failed:`,
      error instanceof Error ? error.message : error,
    );
  }
  // A timed-out request may still have landed: if the claim moved on, the
  // next segment owns the run.
  const row = await db.conversation
    .findUnique({
      where: { id: p.conversationId },
      select: { activeRunStartedAt: true },
    })
    .catch(() => null);
  return row?.activeRunStartedAt &&
    row.activeRunStartedAt.getTime() !== p.claimedAt.getTime()
    ? "handed-off"
    : "failed";
}

async function appendNotice(messageId: string, text: string): Promise<void> {
  const row = await db.message
    .findUnique({ where: { id: messageId }, select: { content: true } })
    .catch(() => null);
  if (!row) return;
  const parts = Array.isArray(row.content) ? row.content : [];
  await db.message
    .update({
      where: { id: messageId },
      data: { content: toPrismaJson([...parts, { type: "text", text }]) },
    })
    .catch(() => undefined);
}
