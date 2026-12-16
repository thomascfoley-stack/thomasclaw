import { db } from "~/server/clients/db";
import { wrapHandoffMessage } from "../agent-directory";
import { parseAgentError } from "../error-parser";
import { generateSegment } from "../generate-segment";
import { memoryOptOut } from "../memory-opt-out";
import {
  handOffRun,
  isRunStopMarked,
  markRunEnded,
  releaseLocalController,
  tryClaimRun,
} from "../run-registry";
import {
  CONTINUE_PROMPT,
  SEGMENT_NOTICES,
  segmentStopConditions,
} from "../run-segments";
import { settleLastRequest } from "../last-request";
import { prepareAgentRun } from "../setup";
import { requestHandoffRun, type HandoffRunRequest } from "./dispatch";
import { decideHandoffStep, isOpenHandoff } from "./handoff";
import { finishHandoff } from "./handoff-store";

// A delegated run: the receiving agent does the handed-over work in its own
// thread, with its normal tools, holding its run slot like any other run
// (so the thread reads as busy and Stop works). Long work is segmented like
// cron and Telegram runs (generate-segment.ts): each segment ends inside the
// function limit and hands the slot to the next through HANDOFF_RUN_PATH.
// When the chain ends, the handoff is closed and its result posted back.

// How often a segment checks whether the user stopped the run from the
// receiving agent's thread.
const STOP_POLL_MS = 3_000;

export type HandoffStart =
  // The segment holds the run slot: do the work after answering.
  | { kind: "run"; run: () => Promise<void> }
  // The handoff is already closed (or was closed here): nothing to do.
  | { kind: "closed" }
  // This segment already started, or its claim moved on.
  | { kind: "taken" }
  | { kind: "not_found" };

type Claim = { controller: AbortController; claimedAt: Date };

export async function startHandoffSegment(
  request: HandoffRunRequest,
  invocationStartedAt: number,
): Promise<HandoffStart> {
  const handoff = await db.agentHandoff.findUnique({
    where: { id: request.handoffId },
    select: {
      id: true,
      instanceId: true,
      status: true,
      brief: true,
      fromConversationId: true,
      toConversationId: true,
      from: { select: { title: true, instanceId: true } },
      to: { select: { title: true, instanceId: true, deletedAt: true } },
    },
  });
  // Both agents must be chats of the account the handoff belongs to.
  if (
    !handoff ||
    handoff.from.instanceId !== handoff.instanceId ||
    handoff.to.instanceId !== handoff.instanceId
  ) {
    return { kind: "not_found" };
  }
  if (!isOpenHandoff(handoff.status)) return { kind: "closed" };
  const memoryOff = request.memoryOff === true;
  // Deleted between the handoff and this segment: it does no more work.
  if (handoff.to.deletedAt) {
    await finishHandoff(
      handoff.id,
      {
        status: "failed",
        error: `${handoff.to.title} was deleted before it could finish.`,
      },
      { memoryOff },
    );
    return { kind: "closed" };
  }
  const target = handoff.toConversationId;

  let claim: Claim;
  let previousClaimedAt: Date | null = null;
  if (request.segment === 1) {
    if (handoff.status !== "queued") return { kind: "taken" };
    const claimed = await tryClaimRun(target);
    if (!claimed) {
      await finishHandoff(
        handoff.id,
        {
          status: "failed",
          error: `${handoff.to.title} was busy with another run.`,
        },
        { memoryOff },
      );
      return { kind: "closed" };
    }
    const started = await db.agentHandoff.updateMany({
      where: { id: handoff.id, status: "queued" },
      data: { status: "running", startedAt: new Date() },
    });
    if (started.count === 0) {
      await markRunEnded(target, claimed.claimedAt);
      return { kind: "taken" };
    }
    claim = claimed;
  } else {
    if (handoff.status !== "running" || !request.claimedAt) {
      return { kind: "taken" };
    }
    previousClaimedAt = new Date(request.claimedAt);
    const moved = await handOffRun(target, previousClaimedAt);
    if (!moved) return { kind: "taken" };
    // Each segment touches the row, which is what keeps it from going stale.
    await db.agentHandoff
      .updateMany({
        where: { id: handoff.id, status: "running" },
        data: { updatedAt: new Date() },
      })
      .catch(() => undefined);
    claim = moved;
  }

  return {
    kind: "run",
    run: () =>
      runHandoffSegment({
        handoffId: handoff.id,
        instanceId: handoff.instanceId,
        target,
        from: { id: handoff.fromConversationId, name: handoff.from.title },
        brief: handoff.brief,
        memoryOff,
        segment: request.segment,
        claim,
        previousClaimedAt,
        invocationStartedAt,
      }),
  };
}

async function runHandoffSegment(p: {
  handoffId: string;
  instanceId: string;
  target: string;
  from: { id: string; name: string };
  brief: string;
  memoryOff: boolean;
  segment: number;
  claim: Claim;
  previousClaimedAt: Date | null;
  invocationStartedAt: number;
}): Promise<void> {
  const watchedClaims = p.previousClaimedAt
    ? [p.claim.claimedAt, p.previousClaimedAt]
    : [p.claim.claimedAt];
  const stopPoll = setInterval(() => {
    isRunStopMarked(p.target, watchedClaims)
      .then((marked) => {
        if (marked) p.claim.controller.abort();
      })
      .catch(() => undefined);
  }, STOP_POLL_MS);
  let closeMcp: () => Promise<void> = () => Promise.resolve();
  let handedOn = false;
  // The brief can say it as well ("don't save this"), and so can the user in
  // this thread while the work is being done.
  let memoryOff = p.memoryOff || memoryOptOut(p.brief);
  const readMemoryOff = async () => {
    const request = await settleLastRequest(p.target).catch(() => null);
    if (request?.memoryOff) memoryOff = true;
  };
  try {
    const prepared = await prepareAgentRun({
      instanceId: p.instanceId,
      source: "web",
      conversationId: p.target,
      handoff: { id: p.handoffId, from: p.from.name, fromId: p.from.id },
      stopWhen: segmentStopConditions(p.invocationStartedAt),
      // Recall and skill selection match the work, not its wrapper.
      recallQuery: p.brief,
      ...(memoryOff && { memoryOff: true }),
      ...(p.segment === 1
        ? { userMessage: wrapHandoffMessage(p.from.name, p.brief) }
        : {
            userMessage: CONTINUE_PROMPT,
            userMessageType: "hidden" as const,
            continues: true,
          }),
    });
    const { agent, messages, assistantMessageId, canResume } = prepared.result;
    closeMcp = prepared.result.closeMcp;

    const segment = await generateSegment({
      agent,
      messages,
      assistantMessageId,
      canResume,
      segment: p.segment,
      invocationStartedAt: p.invocationStartedAt,
      abortController: p.claim.controller,
      logPrefix: "[handoff] agent run",
    });
    await readMemoryOff();
    const step = decideHandoffStep(segment);
    if (step.kind === "finish") {
      await finishHandoff(p.handoffId, step.outcome, { memoryOff });
      return;
    }
    const dispatch = await requestHandoffRun({
      handoffId: p.handoffId,
      segment: p.segment + 1,
      claimedAt: p.claim.claimedAt.toISOString(),
      ...(memoryOff && { memoryOff: true }),
    });
    // A request that timed out may still have landed: if the claim moved
    // on, the next segment owns the run.
    if (
      dispatch === "dispatched" ||
      (await claimMovedOn(p.target, p.claim.claimedAt))
    ) {
      handedOn = true;
      return;
    }
    await finishHandoff(
      p.handoffId,
      { status: "failed", error: SEGMENT_NOTICES.handoffFailed },
      { memoryOff },
    );
  } catch (error) {
    console.error(
      `[handoff] segment ${p.segment} of ${p.handoffId} failed:`,
      error instanceof Error ? error.message : error,
    );
    await readMemoryOff();
    await finishHandoff(
      p.handoffId,
      { status: "failed", error: parseAgentError(error) },
      { memoryOff },
    ).catch(() => undefined);
  } finally {
    clearInterval(stopPoll);
    await closeMcp().catch(() => undefined);
    if (handedOn) {
      releaseLocalController(p.target, p.claim.controller);
    } else {
      await markRunEnded(p.target, p.claim.claimedAt);
    }
  }
}

async function claimMovedOn(
  conversationId: string,
  claimedAt: Date,
): Promise<boolean> {
  const row = await db.conversation
    .findUnique({
      where: { id: conversationId },
      select: { activeRunStartedAt: true },
    })
    .catch(() => null);
  return (
    !!row?.activeRunStartedAt &&
    row.activeRunStartedAt.getTime() > claimedAt.getTime()
  );
}
