import { zodSchema } from "ai";
import type { Tool } from "ai";
import { z } from "zod";
import type { AgentProfileHit } from "../agent-profile";
import { readAgentProfiles } from "../agent-profile-service";
import { runIsFresh } from "../run-registry";
import { listAskableAgents, type AskAgentContext } from "./ask-agent";

const listAgentsSchema = z.object({
  topic: z
    .string()
    .max(500)
    .optional()
    .describe(
      "What you need help with. Agents whose profile fits it best come first.",
    ),
});

export type ListedAgent = {
  id: string;
  name: string;
  role: string | null;
  // What it owns and knows, kept up to date from its instructions, memory
  // and recent work. Null until one has been written.
  profile: string | null;
  memoryBucket: string | null;
  lastActiveAt: string;
  busy: boolean;
  // A named agent in the roster, which can also take handoffs.
  namedAgent: boolean;
};

type AskableAgent = Awaited<ReturnType<typeof listAskableAgents>>[number];

// Pure: joins the profiles onto the agents. With a topic, the agents whose
// profile matched it lead, best first; the rest keep their order.
export function listAgentsWithProfiles(
  agents: AskableAgent[],
  profiles: ReadonlyMap<string, AgentProfileHit>,
  byRelevance: boolean,
): ListedAgent[] {
  const listed = agents.map((agent, index) => ({
    index,
    relevance: profiles.get(agent.id)?.relevance ?? null,
    agent: {
      id: agent.id,
      name: agent.title,
      role: agent.agentRole,
      profile: profiles.get(agent.id)?.text ?? null,
      memoryBucket: agent.memoryBucket,
      lastActiveAt: agent.lastMessageAt.toISOString(),
      busy: runIsFresh(agent.activeRunStartedAt),
      namedAgent: agent.isAgent,
    },
  }));
  if (byRelevance) {
    listed.sort((a, b) => {
      if (a.relevance === null && b.relevance === null)
        return a.index - b.index;
      if (a.relevance === null) return 1;
      if (b.relevance === null) return -1;
      return b.relevance - a.relevance || a.index - b.index;
    });
  }
  return listed.map((entry) => entry.agent);
}

export function createListAgentsTool(
  instanceId: string,
  self: AskAgentContext,
): Tool<
  z.infer<typeof listAgentsSchema>,
  { agents: ListedAgent[]; profilesUnavailable?: true }
> {
  return {
    description:
      "List the user's other agents (their other chats) with a profile of what each owns and knows, so you can choose who to ask or hand work to. Pass a topic to rank them by fit.",
    inputSchema: zodSchema(listAgentsSchema),
    execute: async ({ topic }) => {
      const agents = await listAskableAgents(instanceId, self.conversationId);
      // The list still answers when HydraDB doesn't: names without profiles.
      const profiles = await readAgentProfiles(instanceId, topic).catch(
        (error: Error) => {
          console.error(`[list_agents] profiles unavailable: ${error.message}`);
          return null;
        },
      );
      return {
        agents: listAgentsWithProfiles(
          agents,
          profiles ?? new Map<string, AgentProfileHit>(),
          Boolean(topic?.trim()),
        ),
        ...(profiles === null ? { profilesUnavailable: true as const } : {}),
      };
    },
  };
}
