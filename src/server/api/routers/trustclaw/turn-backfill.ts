import "server-only";
import { db } from "~/server/clients/db";
import { extractEmails, peopleTag } from "~/server/knowledge/people";
import {
  HYDRA_NO_RESULT_ERROR,
  hydraCollectionFor,
  hydraIngestTextDocumentBatch,
  isHydraConfigured,
  type HydraTextDocument,
} from "~/server/clients/hydradb";
import { publishSelfPost } from "~/server/clients/qstash";
import { renderTurn, turnHydraId, type TurnPart } from "./activity-memory";

// Live turn recording (recordTurn, from the agent's onFinish) only covers
// replies made since it shipped. This copies the rest of an instance's chat
// history into HydraDB the same way: one conversation_turn document per
// assistant reply, under the same turn_<messageId> id, so a turn recorded
// live is replaced in place, never duplicated. Resumable by a (createdAt, id)
// cursor on the instance; done once, then live recording carries on.

const PAGE = 50;
const HYDRA_BATCH = 10;
const DEADLINE_RESERVE_MS = 10_000;

function hasTime(deadlineAt: number): boolean {
  return Date.now() < deadlineAt - DEADLINE_RESERVE_MS;
}

export function encodeTurnCursor(at: Date, id: string): string {
  return `${at.toISOString()}|${id}`;
}

export function decodeTurnCursor(
  value: string | null,
): { at: Date; id: string } | null {
  if (!value) return null;
  const split = value.indexOf("|");
  if (split <= 0) return null;
  const at = new Date(value.slice(0, split));
  const id = value.slice(split + 1);
  if (Number.isNaN(at.getTime()) || id.length === 0) return null;
  return { at, id };
}

function asParts(content: unknown): Record<string, unknown>[] {
  if (!Array.isArray(content)) return [];
  return content.filter(
    (part): part is Record<string, unknown> =>
      typeof part === "object" && part !== null,
  );
}

export function turnPartsOf(content: unknown): TurnPart[] {
  const parts: TurnPart[] = [];
  for (const part of asParts(content)) {
    if (part.type === "text" && typeof part.text === "string") {
      if (part.text.trim()) parts.push({ type: "text", text: part.text });
    } else if (
      part.type === "dynamic-tool" &&
      typeof part.toolName === "string"
    ) {
      const record = (value: unknown) =>
        typeof value === "object" && value !== null && !Array.isArray(value)
          ? (value as Record<string, unknown>)
          : undefined;
      parts.push({
        type: "dynamic-tool",
        toolName: part.toolName,
        input: record(part.input) ?? {},
        ...(record(part.output) ? { output: record(part.output) } : {}),
        ...(typeof part.errorText === "string"
          ? { errorText: part.errorText }
          : {}),
      });
    }
  }
  return parts;
}

// User messages are stored as a string (older rows) or as parts.
export function userTextOf(content: unknown): string {
  if (typeof content === "string") return content;
  return asParts(content)
    .filter((part) => part.type === "text" && typeof part.text === "string")
    .map((part) => part.text as string)
    .join("\n")
    .trim();
}

export type TurnBackfillResult = {
  recorded: number;
  skipped: number;
  done: boolean;
  // Where the next pass starts.
  cursor: string | null;
  error: string | null;
};

export async function backfillTurns(params: {
  instanceId: string;
  deadlineAt: number;
}): Promise<TurnBackfillResult> {
  const result: TurnBackfillResult = {
    recorded: 0,
    skipped: 0,
    done: false,
    cursor: null,
    error: null,
  };
  if (!isHydraConfigured()) {
    result.error = "HydraDB is not configured.";
    return result;
  }
  const instance = await db.composioClawInstance.findUnique({
    where: { id: params.instanceId },
    select: { hydraTurnBackfillCursor: true, hydraTurnBackfillDoneAt: true },
  });
  if (!instance) {
    result.done = true;
    return result;
  }
  if (instance.hydraTurnBackfillDoneAt) {
    result.done = true;
    return result;
  }
  const collection = hydraCollectionFor(params.instanceId);
  let cursor = decodeTurnCursor(instance.hydraTurnBackfillCursor);
  result.cursor = instance.hydraTurnBackfillCursor;

  while (hasTime(params.deadlineAt)) {
    const replies = await db.message.findMany({
      where: {
        instanceId: params.instanceId,
        role: "assistant",
        messageType: "regular",
        memoryOff: false,
        conversationId: { not: null },
        ...(cursor
          ? {
              OR: [
                { createdAt: { gt: cursor.at } },
                { createdAt: cursor.at, id: { gt: cursor.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: PAGE,
      select: {
        id: true,
        content: true,
        source: true,
        createdAt: true,
        conversationId: true,
        conversation: { select: { title: true } },
      },
    });
    if (replies.length === 0) {
      await db.composioClawInstance.update({
        where: { id: params.instanceId },
        data: { hydraTurnBackfillDoneAt: new Date() },
      });
      result.done = true;
      return result;
    }

    for (let offset = 0; offset < replies.length; offset += HYDRA_BATCH) {
      if (!hasTime(params.deadlineAt)) return result;
      const batch = replies.slice(offset, offset + HYDRA_BATCH);
      const sources: HydraTextDocument[] = [];
      for (const reply of batch) {
        const parts = turnPartsOf(reply.content);
        if (parts.length === 0 || !reply.conversationId) {
          result.skipped += 1;
          continue;
        }
        // The user message this reply answers: the latest one before it in
        // the same conversation (a visible one when there is one).
        const asked =
          (await db.message.findFirst({
            where: {
              conversationId: reply.conversationId,
              role: "user",
              messageType: "regular",
              createdAt: { lte: reply.createdAt },
            },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            select: { content: true },
          })) ??
          (await db.message.findFirst({
            where: {
              conversationId: reply.conversationId,
              role: "user",
              createdAt: { lte: reply.createdAt },
            },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            select: { content: true },
          }));
        const { title, text } = renderTurn({
          conversationTitle: reply.conversation?.title ?? null,
          source: reply.source,
          userText: asked ? userTextOf(asked.content) : "",
          parts,
          at: reply.createdAt,
        });
        sources.push({
          id: turnHydraId(reply.id),
          type: "conversation_turn",
          title,
          timestamp: reply.createdAt.toISOString(),
          text,
          additionalMetadata: {
            entity: "turn",
            source: reply.source,
            conversation: reply.conversationId,
            ...peopleTag(extractEmails(text)),
          },
        });
      }

      if (sources.length > 0) {
        let written: Awaited<ReturnType<typeof hydraIngestTextDocumentBatch>>;
        try {
          written = await hydraIngestTextDocumentBatch({ collection, sources });
        } catch (error) {
          // Nothing confirmed: the cursor stays before this batch.
          result.error = error instanceof Error ? error.message : "unknown";
          return result;
        }
        // An item HydraDB didn't answer for is retried next time; one it
        // refused outright is logged and moved past, so it can't block the
        // rest of the history.
        if (written.some((row) => row.error === HYDRA_NO_RESULT_ERROR)) {
          result.error = HYDRA_NO_RESULT_ERROR;
          return result;
        }
        for (const row of written) {
          if (row.status === "failed") {
            result.skipped += 1;
            console.error(
              `[turn-backfill] HydraDB refused ${row.id} for ${params.instanceId}: ${row.error ?? "no reason"}`,
            );
          } else {
            result.recorded += 1;
          }
        }
      }

      const last = batch[batch.length - 1]!;
      cursor = { at: last.createdAt, id: last.id };
      result.cursor = encodeTurnCursor(last.createdAt, last.id);
      await db.composioClawInstance.update({
        where: { id: params.instanceId },
        data: { hydraTurnBackfillCursor: result.cursor },
      });
    }
  }
  return result;
}

// ---- Chaining and the daily sweep -----------------------------------------
// Like Assistant sources (sources/continue.ts): a pass that runs out of time
// hands on to the next through QStash; without QStash the daily sweep
// resumes from the cursor.

export const TURN_BACKFILL_CONTINUE_PATH = "/api/knowledge/turns/continue";
export const CHAINED_TURN_BUDGET_MS = 240_000;
export const MAX_TURN_HOPS = 200;
const MAX_INSTANCES_PER_SWEEP = 25;
const PER_INSTANCE_SWEEP_BUDGET_MS = 60_000;

export async function backfillTurnsChained(params: {
  instanceId: string;
  deadlineAt: number;
  hop?: number;
}): Promise<TurnBackfillResult> {
  const hop = params.hop ?? 0;
  const result = await backfillTurns(params);
  const progressed = result.recorded + result.skipped > 0;
  if (!result.done && progressed && hop < MAX_TURN_HOPS) {
    await publishSelfPost({
      path: TURN_BACKFILL_CONTINUE_PATH,
      body: { instanceId: params.instanceId, hop: hop + 1 },
      // One continuation per resume point, however often it is published.
      deduplicationId: `turns-${params.instanceId}-${result.cursor ?? "start"}`,
    }).catch((error: unknown) => {
      console.error(
        `[turn-backfill] continuation failed for ${params.instanceId}`,
        error instanceof Error ? error.message : error,
      );
    });
  }
  return result;
}

// From the daily cron: every instance whose history isn't recorded yet gets
// a bounded pass (and its chain). Never throws.
export async function backfillDueTurns(
  startBy: number,
  hardDeadline: number,
): Promise<{ instances: number; recorded: number }> {
  let instances = 0;
  let recorded = 0;
  if (!isHydraConfigured()) return { instances, recorded };
  const pending = await db.composioClawInstance.findMany({
    where: { hydraTurnBackfillDoneAt: null },
    select: { id: true },
    orderBy: { createdAt: "asc" },
    take: MAX_INSTANCES_PER_SWEEP,
  });
  for (const instance of pending) {
    if (Date.now() > startBy) break;
    try {
      const result = await backfillTurnsChained({
        instanceId: instance.id,
        deadlineAt: Math.min(
          Date.now() + PER_INSTANCE_SWEEP_BUDGET_MS,
          hardDeadline,
        ),
      });
      instances += 1;
      recorded += result.recorded;
    } catch (error) {
      console.error(
        `[turn-backfill] sweep pass failed for ${instance.id}`,
        error instanceof Error ? error.message : error,
      );
    }
  }
  return { instances, recorded };
}
