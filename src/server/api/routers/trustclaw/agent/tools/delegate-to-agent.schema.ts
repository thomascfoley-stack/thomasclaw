import { z } from "zod";
import { HANDOFF_BRIEF_MAX, HANDOFF_TITLE_MAX } from "../handoff/handoff";

export const delegateToAgentSchema = z.object({
  agent: z
    .string()
    .min(1)
    .describe(
      "The agent to hand the work to: its name or id, as list_agents returns it",
    ),
  task: z
    .string()
    .min(1)
    .max(HANDOFF_BRIEF_MAX)
    .describe(
      "The brief: what to do, with everything that agent needs to do it and what to report back. It does not see this chat.",
    ),
  title: z
    .string()
    .max(HANDOFF_TITLE_MAX)
    .optional()
    .describe("A short label for the handoff, shown to the user"),
});

export type DelegateToAgentInput = z.infer<typeof delegateToAgentSchema>;
