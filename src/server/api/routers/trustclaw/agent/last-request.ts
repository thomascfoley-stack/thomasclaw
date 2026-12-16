import { db } from "~/server/clients/db";
import { markMemoryOff } from "./memory-off-turns";
import { memoryOptOut } from "./memory-opt-out";
import { isContinuePrompt } from "./run-segments";
import { isAddition, steerText, takePendingSteers } from "./steer";

// The request a chat is working on, or worked on last: what the person asked
// and everything they added while it was being done. It is read from the
// messages, so every segment of a long run sees the same one.
export type ChatRequest = {
  at: Date;
  text: string;
  // Any part of it said not to use or save memory.
  memoryOff: boolean;
};

const MAX_MESSAGES = 60;

// `until` leaves out what was written since. `retry`: the last message is asked
// again, also when it is a scheduled task's.
export async function readLastRequest(
  conversationId: string,
  until?: Date,
  retry = false,
): Promise<ChatRequest | null> {
  const rows = await db.message.findMany({
    where: {
      conversationId,
      role: "user",
      // As /api/chat looks up what to retry: hidden ones are from incognito, a
      // room or the app itself.
      messageType: "regular",
      // A scheduled task can run in the same chat meanwhile.
      ...(!retry && { source: { not: "cron" as const } }),
      ...(until && { createdAt: { lte: until } }),
    },
    orderBy: { createdAt: "desc" },
    take: MAX_MESSAGES,
    select: { content: true, createdAt: true, memoryOff: true, source: true },
  });
  const said = rows
    .filter((row, i) => row.source !== "cron" || i === 0)
    .map((row) => ({ ...row, text: steerText(row.content) }))
    .filter((row) => !isContinuePrompt(row.text));
  const first = said.findIndex((row) => !isAddition(row.content));
  const request = said.slice(0, first === -1 ? said.length : first + 1);
  const own = request.at(-1);
  if (!own) return null;
  return {
    at: own.createdAt,
    text: request
      .map((row) => row.text)
      .filter(Boolean)
      .reverse()
      .join("\n"),
    memoryOff: request.some((row) => row.memoryOff || memoryOptOut(row.text)),
  };
}

// Takes in what was added to the last request and not seen by its run, and
// returns the request as it now is. "Don't save this" counts for all of it,
// also when the run was over by then. `until`: when the run that asks began, if
// it starts a request of its own. `retry`: as above.
export async function settleLastRequest(
  conversationId: string,
  until?: Date,
  retry = false,
): Promise<ChatRequest | null> {
  const added = await takePendingSteers(conversationId, { until });
  const request = await readLastRequest(conversationId, until, retry);
  if (added.length > 0 && request?.memoryOff) {
    await markMemoryOff(conversationId, request.at);
  }
  return request;
}
