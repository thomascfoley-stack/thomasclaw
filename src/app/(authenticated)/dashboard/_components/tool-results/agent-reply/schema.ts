import {
  getToolName,
  isToolUIPart,
  type DynamicToolUIPart,
  type ToolUIPart,
  type UIMessage,
} from "ai";
import { z } from "zod";

const reply = z
  .object({
    asked: z.literal(true),
    agent: z.string().min(1),
    agentId: z.string().min(1),
    personalityId: z.string().nullable().optional(),
    reply: z.string().min(1),
  })
  .passthrough();

export type AgentReplyData = {
  agent: string;
  agentId: string;
  personalityId: string | null;
  reply: string;
};

// Whether a message part is a member's answer that renders as a card.
export function isAgentReplyPart(part: UIMessage["parts"][number]): boolean {
  if (!isToolUIPart(part)) return false;
  return parseAgentReply(part) !== null;
}

// Another agent's answer to ask_agent, read from the tool's persisted
// output. A failed call yields null, so the plain chip shows its error.
export function parseAgentReply(
  toolCall: DynamicToolUIPart | ToolUIPart,
): AgentReplyData | null {
  if (getToolName(toolCall) !== "ask_agent") return null;
  if (toolCall.state !== "output-available") return null;
  const parsed = reply.safeParse(toolCall.output);
  if (!parsed.success) return null;
  return {
    agent: parsed.data.agent,
    agentId: parsed.data.agentId,
    personalityId: parsed.data.personalityId ?? null,
    reply: parsed.data.reply,
  };
}
