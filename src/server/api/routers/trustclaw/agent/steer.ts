import { db } from "~/server/clients/db";
import { toPrismaJson } from "./context/build-context";

// Adding to a running task. A message the user sends while a run is in
// flight is stored as an ordinary user row carrying a pending mark; the run
// picks it up at its next step (prepareStep), and a run that ends with one
// still pending carries on for another segment instead of stopping. Once
// taken in the row is a normal user message that still says it was an
// addition, so it counts as part of the request before it (last-request.ts).

export const STEER_PART = "data-steer";
const TAKEN_PART = "data-steer-taken";

type StoredPart = { type: string; text?: string };

export function steerContent(text: string): StoredPart[] {
  return [{ type: "text", text }, { type: STEER_PART }];
}

function partsOf(content: unknown): StoredPart[] {
  if (!Array.isArray(content)) return [];
  return content.filter(
    (part): part is StoredPart =>
      typeof part === "object" &&
      part !== null &&
      typeof (part as { type?: unknown }).type === "string",
  );
}

export function steerText(content: unknown): string {
  return partsOf(content)
    .filter((part) => part.type === "text" && typeof part.text === "string")
    .map((part) => part.text ?? "")
    .join("\n")
    .trim();
}

export function takenIn(content: unknown): StoredPart[] {
  return [
    ...partsOf(content).filter((part) => part.type !== STEER_PART),
    { type: TAKEN_PART },
  ];
}

export function isPending(content: unknown): boolean {
  return partsOf(content).some((part) => part.type === STEER_PART);
}

export function isAddition(content: unknown): boolean {
  return (
    isPending(content) ||
    partsOf(content).some((part) => part.type === TAKEN_PART)
  );
}

// What the model reads for a message that arrived mid-run.
export function steerPrompt(text: string): string {
  return `[The user added this while you were working. Fold it into the task you're on and keep going: don't restart, don't redo finished steps, and don't treat it as a separate request unless it changes what they asked for.]\n\n${text}`;
}

export type SteerInjection<M> = { at: number; message: M };

// prepareStep's messages are rebuilt from the run's own steps on every
// step, so an addition has to be put back each time, at the point in the
// transcript where it arrived (`at` = how many of the run's messages
// existed then).
export function withInjections<M>(
  messages: M[],
  injections: SteerInjection<M>[],
): M[] {
  if (injections.length === 0) return messages;
  const out: M[] = [];
  let next = 0;
  messages.forEach((message, index) => {
    while (next < injections.length && injections[next]!.at <= index) {
      out.push(injections[next]!.message);
      next += 1;
    }
    out.push(message);
  });
  while (next < injections.length) {
    out.push(injections[next]!.message);
    next += 1;
  }
  return out;
}

const pendingWhere = (conversationId: string) => ({
  conversationId,
  role: "user" as const,
  messageType: "regular" as const,
  content: { array_contains: [{ type: STEER_PART }] },
});

export async function hasPendingSteers(
  conversationId: string,
): Promise<boolean> {
  const row = await db.message.findFirst({
    where: pendingWhere(conversationId),
    select: { id: true },
  });
  return row !== null;
}

// Where a consumed addition sits in the transcript: just before the reply
// row that took it in, after whatever came before that row. Later contexts
// then read "asked, added, answered" instead of an answer followed by a
// message that looks unanswered.
function slotBefore(replyAt: Date, previousAt: Date | null, index: number) {
  const floor = previousAt ? previousAt.getTime() + 1 : replyAt.getTime() - 500;
  const middle = Math.floor((floor + replyAt.getTime()) / 2);
  return new Date(Math.min(middle + index, replyAt.getTime() - 1));
}

// Take every pending addition in the conversation: settle its mark and
// return its text, oldest first. With `replyRowAt`, the additions are put
// just before that reply row (see slotBefore), wherever they were stored;
// without it the rows stay where they are, which is right when they are
// about to be loaded as part of the transcript. `until` leaves out the ones
// written since then: they belong to a newer run. `memoryOff` says the run
// that takes them has memory turned off, so they aren't remembered either.
export async function takePendingSteers(
  conversationId: string,
  run: { replyRowAt?: Date; until?: Date; memoryOff?: boolean } = {},
): Promise<string[]> {
  const { replyRowAt, until, memoryOff } = run;
  const rows = await db.message.findMany({
    where: {
      ...pendingWhere(conversationId),
      ...(until && { createdAt: { lte: until } }),
    },
    select: { id: true, content: true, createdAt: true },
    orderBy: { createdAt: "asc" },
  });
  if (rows.length === 0) return [];

  const previous = replyRowAt
    ? await db.message.findFirst({
        where: {
          conversationId,
          createdAt: { lt: replyRowAt },
          NOT: { id: { in: rows.map((row) => row.id) } },
        },
        orderBy: { createdAt: "desc" },
        select: { createdAt: true },
      })
    : null;

  const texts: string[] = [];
  for (const [index, row] of rows.entries()) {
    await db.message.update({
      where: { id: row.id },
      data: {
        content: toPrismaJson(takenIn(row.content)),
        ...(memoryOff && { memoryOff: true }),
        ...(replyRowAt && {
          createdAt: slotBefore(replyRowAt, previous?.createdAt ?? null, index),
        }),
      },
    });
    const text = steerText(row.content);
    if (text) texts.push(text);
  }
  return texts;
}
