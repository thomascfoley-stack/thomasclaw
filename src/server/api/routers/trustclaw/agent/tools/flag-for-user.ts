import { zodSchema } from "ai";
import type { Tool } from "ai";
import { z } from "zod";
import { raiseAgentFlag } from "../agent-flags";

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
      const flag = await raiseAgentFlag({
        instanceId,
        conversationId,
        title,
        detail,
      });
      return { flagged: true, ...flag };
    },
  };
}
