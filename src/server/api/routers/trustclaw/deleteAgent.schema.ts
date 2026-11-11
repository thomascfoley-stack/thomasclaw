import { z } from "zod";
import { AGENT_DELETE_JOB_CHOICES } from "./agent/agent-lifecycle";

export const deleteAgentInput = z
  .object({
    id: z.string().min(1),
    // What happens to its scheduled tasks; the heartbeat always pauses.
    jobs: z.enum(AGENT_DELETE_JOB_CHOICES).default("pause"),
    // The agent that takes the tasks over, for "handoff".
    heirId: z.string().min(1).optional(),
  })
  .refine((input) => input.jobs !== "handoff" || !!input.heirId, {
    message: "Pick the agent that takes the tasks over",
    path: ["heirId"],
  });

export type DeleteAgentInput = z.infer<typeof deleteAgentInput>;
