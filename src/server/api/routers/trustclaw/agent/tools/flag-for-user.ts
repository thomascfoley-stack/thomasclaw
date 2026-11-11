import { zodSchema } from "ai";
import type { Tool } from "ai";
import { z } from "zod";
import { db } from "~/server/clients/db";

const flagForUserSchema = z.object({
  title: z
    .string()
    .min(1)
    .max(140)
    .describe("What needs the user, in one short line they can act on"),
  detail: z
    .string()
    .max(2000)
    .optional()
    .describe("What they need to know to decide, and what you prepared"),
});
type FlagForUserInput = z.infer<typeof flagForUserSchema>;

// The agent's one way to reach the user when they aren't in the thread: an
// item in the "Needs you" inbox. Raising the same open title again is a
// no-op, so an hourly check can't pile up duplicates.
export function createFlagForUserTool(
  instanceId: string,
  conversationId: string,
): Tool<
  FlagForUserInput,
  { flagged: boolean; id: string; title: string; alreadyOpen: boolean }
> {
  return {
    description:
      "Put something in the user's 'Needs you' inbox: a decision, approval or reply only they can give, or something that broke. Not for routine status.",
    inputSchema: zodSchema(flagForUserSchema),
    execute: async ({ title, detail }) => {
      const clean = title.trim();
      const open = await db.agentFlag.findFirst({
        where: { conversationId, resolvedAt: null, title: clean },
        select: { id: true },
      });
      if (open) {
        return { flagged: true, id: open.id, title: clean, alreadyOpen: true };
      }
      const flag = await db.agentFlag.create({
        data: {
          instanceId,
          conversationId,
          title: clean,
          detail: detail?.trim() ? detail.trim() : null,
        },
        select: { id: true },
      });
      return { flagged: true, id: flag.id, title: clean, alreadyOpen: false };
    },
  };
}
