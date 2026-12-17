import { z } from "zod";
import { db } from "~/server/clients/db";
import { FROM_PART } from "./memory-off-turns";

// On what came from another agent or chat (a tool's result, the report of a
// handoff) when a space was read for it.
export const READ_SPACE = { readSpace: true } as const;

// When a tool gave the run what is from a space. Its reply row is older: it is
// made when the reply begins.
export const readNow = () => ({ readAt: new Date().toISOString() });

export type OnChatsRead = (
  chats: string[],
) => Promise<Partial<typeof READ_SPACE & ReturnType<typeof readNow>>>;

// No reply takes longer: the routes that run agents stop at 300 seconds.
const LONGEST_REPLY_MS = 300_000;

const parts = z.array(
  z.object({
    toolName: z.string().optional(),
    readSpace: z.literal(true).optional(),
    output: z
      .object({
        companyOnly: z.literal(true).optional(),
        readSpace: z.literal(true).optional(),
        readAt: z.string().datetime().optional(),
      })
      .optional()
      .catch(undefined),
  }),
);

// Whether the agent of one of these chats has read a space, other than the
// company brain, or was passed on something from one, since the person last
// wrote there. It asks the messages themselves: what is loaded for a run leaves
// out what was summed up meanwhile. Scheduled tasks and other agents' messages
// aren't the person's words. `began`: a scheduled task sees nothing from before
// it began. `from`: chats in which what the person wrote counts too, by then
// (the one a question or work comes from). `until`: what they wrote in the chats
// themselves counts up to then. `hidden`: what was read for a standup or a
// heartbeat counts too, which the chat doesn't show but a flag can quote.
export async function readSpaceSinceAsked(
  chats: string[],
  {
    began = new Date(0),
    from = [],
    until,
    hidden = false,
  }: {
    began?: Date;
    from?: Array<{ chat: string; at?: Date }>;
    until?: Date;
    hidden?: boolean;
  } = {},
): Promise<boolean> {
  const [elsewhere, here] = await Promise.all([
    Promise.all(from.map(({ chat, at }) => lastWritten(chat, at))),
    Promise.all(chats.map((chat) => lastWritten(chat, until))),
  ]);
  const asked = new Map(
    chats.map((chat, i) => [chat, Math.max(here[i]!, ...elsewhere)]),
  );
  const replies = await db.message.findMany({
    where: {
      role: "assistant",
      createdAt: { gte: began },
      AND: [
        {
          OR: [
            { messageType: "regular" },
            ...(hidden
              ? [{ messageType: "hidden" as const, source: "cron" as const }]
              : []),
          ],
        },
        {
          OR: [...asked].map(([conversationId, at]) => ({
            conversationId,
            createdAt: { gte: new Date(at - LONGEST_REPLY_MS) },
          })),
        },
        {
          OR: [
            { type: "dynamic-tool", toolName: "space_search" },
            { output: READ_SPACE },
            READ_SPACE,
          ].map((part) => ({ content: { array_contains: [part] } })),
        },
      ],
    },
    select: { conversationId: true, content: true, createdAt: true },
  });
  return replies.some(({ conversationId, content, createdAt }) =>
    parts.parse(content).some(({ toolName, readSpace, output }) => {
      const read =
        readSpace ??
        output?.readSpace ??
        (toolName === "space_search" && !output?.companyOnly);
      const at = +new Date(output?.readAt ?? createdAt);
      return read && at >= (asked.get(conversationId ?? "") ?? 0);
    }),
  );
}

async function lastWritten(
  conversationId: string,
  until?: Date,
): Promise<number> {
  const message = await db.message.findFirst({
    where: {
      conversationId,
      messageType: "regular",
      role: "user",
      source: { not: "cron" },
      NOT: { content: { array_contains: [{ type: FROM_PART }] } },
      ...(until && { createdAt: { lte: until } }),
    },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  return +(message?.createdAt ?? 0);
}
