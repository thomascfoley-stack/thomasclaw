import { getToolName, type DynamicToolUIPart, type ToolUIPart } from "ai";
import { z } from "zod";

const handoff = z
  .object({
    delegated: z.literal(true),
    handoffId: z.string().min(1),
    agent: z.string().min(1),
    agentId: z.string().min(1),
    title: z.string().min(1),
  })
  .passthrough();

export type HandoffCardData = {
  handoffId: string;
  agent: string;
  agentId: string;
  title: string;
};

// A handoff delegate_to_agent started, read from the tool's persisted
// output. A refused or failed call yields null, so the plain chip shows its
// error.
export function parseHandoff(
  toolCall: DynamicToolUIPart | ToolUIPart,
): HandoffCardData | null {
  if (getToolName(toolCall) !== "delegate_to_agent") return null;
  if (toolCall.state !== "output-available") return null;
  const parsed = handoff.safeParse(toolCall.output);
  if (!parsed.success) return null;
  return {
    handoffId: parsed.data.handoffId,
    agent: parsed.data.agent,
    agentId: parsed.data.agentId,
    title: parsed.data.title,
  };
}
