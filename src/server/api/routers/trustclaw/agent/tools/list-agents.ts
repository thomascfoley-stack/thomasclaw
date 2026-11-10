import { zodSchema } from "ai";
import type { Tool } from "ai";
import { z } from "zod";
import { runIsFresh } from "../run-registry";
import { listAskableAgents, type AskAgentContext } from "./ask-agent";

const listAgentsSchema = z.object({});

export function createListAgentsTool(
  instanceId: string,
  self: AskAgentContext,
): Tool<
  z.infer<typeof listAgentsSchema>,
  {
    agents: Array<{
      id: string;
      name: string;
      memoryBucket: string | null;
      lastActiveAt: string;
      busy: boolean;
    }>;
  }
> {
  return {
    description:
      "List the user's other agents (their other chats) that ask_agent can reach",
    inputSchema: zodSchema(listAgentsSchema),
    execute: async () => {
      const agents = await listAskableAgents(instanceId, self.conversationId);
      return {
        agents: agents.map((agent) => ({
          id: agent.id,
          name: agent.title,
          memoryBucket: agent.memoryBucket,
          lastActiveAt: agent.lastMessageAt.toISOString(),
          busy: runIsFresh(agent.activeRunStartedAt),
        })),
      };
    },
  };
}
