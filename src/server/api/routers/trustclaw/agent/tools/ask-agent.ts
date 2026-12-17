import { zodSchema } from "ai";
import type { Tool } from "ai";
import { db } from "~/server/clients/db";
import { matchAgent, wrapAgentMessage } from "../agent-directory";
import { recordAgentExchange } from "../agent-exchange";
import { parseAgentError } from "../error-parser";
import { markRunEnded, tryClaimRun } from "../run-registry";
import { READ_SPACE, readNow } from "../space-read-since";
import { askAgentSchema, type AskAgentInput } from "./ask-agent.schema";

// Long enough for a real answer, short enough to finish inside the calling
// run's own step budget (see run-segments.ts).
const ASK_TIMEOUT_MS = 150_000;
const TIMEOUT_NOTICE = "I ran out of time before I could answer.";

export type AskAgentContext = {
  // The chat doing the asking.
  conversationId: string;
  name: string;
  // False when this request turned memory off: answers aren't kept for the
  // user's other agents to recall, and the agent asked or handed work runs
  // without memory too.
  remember?: boolean;
  // The asking chat is a room: what its members say stays in the room, so
  // the exchange is not shown in (or loaded by) the member's own thread.
  room?: boolean;
  // Told when an answer comes from an agent that read a space for it.
  onSpaceRead?: () => void;
};

type AskAgentResult =
  | {
      asked: true;
      agent: string;
      agentId: string;
      personalityId: string | null;
      reply: string;
      readSpace?: true;
      readAt?: string;
    }
  | { asked: false; error: string };

// Chats another agent may be asked: the user's ordinary chats, never this
// one, a group, the quick chat or a deleted agent. Named agents come first.
export async function listAskableAgents(
  instanceId: string,
  selfConversationId: string,
) {
  const rows = await db.conversation.findMany({
    where: {
      instanceId,
      kind: "chat",
      id: { not: selfConversationId },
      memberIds: { isEmpty: true },
      isQuick: false,
      deletedAt: null,
      threadParentId: null,
    },
    select: {
      id: true,
      title: true,
      isAgent: true,
      agentRole: true,
      agentInstructions: true,
      personalityId: true,
      memoryBucket: true,
      lastMessageAt: true,
      activeRunStartedAt: true,
    },
    orderBy: [{ isAgent: "desc" }, { lastMessageAt: "desc" }],
    take: 100,
  });
  return rows;
}

export function createAskAgentTool(
  instanceId: string,
  self: AskAgentContext,
): Tool<AskAgentInput, AskAgentResult> {
  return {
    description: self.room
      ? "Ask one of the user's agents a question and get its answer. It answers from its own memory and tools, and sees only what you send it: the exchange stays in this room, not in its own thread."
      : "Ask another of the user's agents (their other chats) a question and get its answer. It answers from its own memory and tools, and the exchange is kept in its thread.",
    inputSchema: zodSchema(askAgentSchema),
    execute: async ({ agent, message }) => {
      const agents = await listAskableAgents(instanceId, self.conversationId);
      const found = matchAgent(agent, agents);
      if (found.kind === "none") {
        return {
          asked: false,
          error: `No agent called "${agent}". Call list_agents to see who there is.`,
        };
      }
      if (found.kind === "ambiguous") {
        return {
          asked: false,
          error: `"${agent}" matches several agents: ${found.titles.join(", ")}. Use the exact name or id.`,
        };
      }
      const target = agents.find((row) => row.id === found.agent.id);
      if (!target) return { asked: false, error: "That agent is gone." };

      const claim = await tryClaimRun(target.id);
      if (!claim) {
        return {
          asked: false,
          error: `${target.title} is busy with another run. Try again shortly.`,
        };
      }
      const deadline = setTimeout(
        () => claim.controller.abort(),
        ASK_TIMEOUT_MS,
      );
      try {
        // Imported here: the runner imports prepareAgentRun, which builds
        // this tool.
        const { runAgent } = await import("~/server/workers/agent-runner");
        const space = { read: false };
        const result = await runAgent({
          instanceId,
          conversationId: target.id,
          source: "web",
          userMessage: wrapAgentMessage(self.name, message),
          // What it looks up and what turns memory off is the question, not
          // its tags.
          recallQuery: message,
          consult: {
            from: self.name,
            fromId: self.conversationId,
            ...(self.room && { hidden: true }),
          },
          ...(self.remember === false && { memoryOff: true }),
          onSpaceRead: () => {
            space.read = true;
          },
          abortSignal: claim.controller.signal,
          abortNotice: TIMEOUT_NOTICE,
        });
        const reply = result.text.trim();
        if (space.read) self.onSpaceRead?.();
        if (reply && self.remember !== false && !space.read) {
          // What this agent concluded, where the user's other agents'
          // recall can find it (shared-recall.ts).
          void recordAgentExchange(instanceId, {
            kind: "consult",
            agent: { id: target.id, name: target.title },
            from: { id: self.conversationId, name: self.name },
            question: message,
            answer: reply,
            at: new Date(),
          });
        }
        return {
          asked: true,
          agent: target.title,
          agentId: target.id,
          personalityId: target.personalityId,
          reply: reply || "(no answer)",
          ...(space.read && { ...READ_SPACE, ...readNow() }),
        };
      } catch (error) {
        const late = claim.controller.signal.aborted;
        console.error(
          `[ask_agent] ${target.id} failed: ${late ? "out of time" : error instanceof Error ? error.message : "unknown error"}`,
        );
        return {
          asked: false,
          error: late
            ? `${target.title} couldn't answer: it ran out of time.`
            : `${target.title} couldn't answer. ${parseAgentError(error)}`,
        };
      } finally {
        clearTimeout(deadline);
        await markRunEnded(target.id, claim.claimedAt);
      }
    },
  };
}
