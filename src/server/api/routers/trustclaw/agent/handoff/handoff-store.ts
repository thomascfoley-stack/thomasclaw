import { Prisma } from "~/generated/prisma/client";
import { db } from "~/server/clients/db";
import { recordAgentExchange } from "../agent-exchange";
import { READ_SPACE, readSpaceSinceAsked } from "../space-read-since";
import {
  HANDOFF_BRIEF_MAX,
  HANDOFF_STALE_MS,
  OPEN_HANDOFF_STATUSES,
  STALE_HANDOFF_ERROR,
  renderHandoffReport,
  type HandoffOutcome,
} from "./handoff";

// The agent_handoff ledger. Every transition is conditional on the row still
// being open, so a handoff is finished, and its result posted back, once.

const OPEN = [...OPEN_HANDOFF_STATUSES];

// Null when the receiving agent already has an open handoff: the partial
// unique index decides, so two delegating runs can't both win.
export async function openHandoff(input: {
  instanceId: string;
  fromConversationId: string;
  toConversationId: string;
  title: string;
  brief: string;
}): Promise<{ id: string } | null> {
  try {
    return await db.agentHandoff.create({
      data: {
        instanceId: input.instanceId,
        fromConversationId: input.fromConversationId,
        toConversationId: input.toConversationId,
        title: input.title,
        brief: input.brief.trim().slice(0, HANDOFF_BRIEF_MAX),
      },
      select: { id: true },
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return null;
    }
    throw error;
  }
}

// Closes an open handoff and posts the outcome into the delegating agent's
// thread. False when it was already closed (or its agents are gone).
// `memoryOff` keeps the report out of everything that remembers.
export async function finishHandoff(
  id: string,
  outcome: HandoffOutcome,
  options: { now?: Date; memoryOff?: boolean } = {},
): Promise<boolean> {
  const { now = new Date(), memoryOff = false } = options;
  const settled = await db.agentHandoff.updateMany({
    where: { id, status: { in: OPEN } },
    data: {
      status: outcome.status,
      resultSummary: outcome.status === "done" ? outcome.summary : null,
      error: outcome.status === "failed" ? outcome.error : null,
      finishedAt: now,
    },
  });
  if (settled.count === 0) return false;

  const handoff = await db.agentHandoff.findUnique({
    where: { id },
    select: {
      instanceId: true,
      title: true,
      brief: true,
      createdAt: true,
      fromConversationId: true,
      toConversationId: true,
      from: { select: { title: true, instanceId: true } },
      to: { select: { title: true, instanceId: true } },
    },
  });
  // Both threads must still be this account's: the report is written into
  // one of them.
  if (
    !handoff ||
    handoff.from.instanceId !== handoff.instanceId ||
    handoff.to.instanceId !== handoff.instanceId
  ) {
    return false;
  }

  // What held the agent that did the work holds the one that reads of it,
  // whatever the person told that agent meanwhile.
  const readSpace =
    outcome.status === "done" &&
    (await readSpaceSinceAsked([handoff.toConversationId], {
      from: [{ chat: handoff.fromConversationId, at: handoff.createdAt }],
      until: handoff.createdAt,
    }).catch(() => true));
  await db.message.create({
    data: {
      instanceId: handoff.instanceId,
      conversationId: handoff.fromConversationId,
      role: "assistant",
      content: [
        {
          type: "text",
          text: renderHandoffReport({
            agent: handoff.to.title,
            title: handoff.title,
            outcome,
          }),
          ...(readSpace && READ_SPACE),
        },
      ],
      source: "web",
      ...(memoryOff && { memoryOff: true }),
    },
  });
  await db.conversation
    .update({
      where: { id: handoff.fromConversationId },
      data: { lastMessageAt: now },
    })
    .catch(() => undefined);
  await db.agentHandoff
    .update({ where: { id }, data: { reportedAt: now } })
    .catch(() => undefined);

  if (outcome.status === "done" && !memoryOff && !readSpace) {
    const instance = await db.composioClawInstance
      .findUnique({
        where: { id: handoff.instanceId },
        select: { incognitoMode: true },
      })
      .catch(() => null);
    // Incognito keeps nothing in memory, a handoff's result included.
    if (instance && !instance.incognitoMode) {
      void recordAgentExchange(handoff.instanceId, {
        kind: "handoff",
        key: `h${id}`,
        agent: { id: handoff.toConversationId, name: handoff.to.title },
        from: { id: handoff.fromConversationId, name: handoff.from.title },
        question: handoff.brief,
        answer: outcome.summary,
        at: now,
      });
    }
  }
  return true;
}

// An open handoff no segment has touched for HANDOFF_STALE_MS has no run
// behind it: close it as failed so it stops blocking its agent.
export async function settleStaleHandoffs(
  where: { instanceId: string; toConversationId?: string },
  now: Date = new Date(),
): Promise<number> {
  const stale = await db.agentHandoff.findMany({
    where: {
      ...where,
      status: { in: OPEN },
      updatedAt: { lt: new Date(now.getTime() - HANDOFF_STALE_MS) },
    },
    select: { id: true },
    take: 20,
  });
  let settled = 0;
  for (const row of stale) {
    const closed = await finishHandoff(
      row.id,
      { status: "failed", error: STALE_HANDOFF_ERROR },
      // Whether memory was off for it isn't kept, so it counts as off.
      { now, memoryOff: true },
    ).catch(() => false);
    if (closed) settled++;
  }
  return settled;
}
