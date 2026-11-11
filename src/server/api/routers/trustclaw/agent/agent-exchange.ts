import { randomUUID } from "node:crypto";
import moment from "moment-timezone";
import {
  hydraCollectionFor,
  hydraIngestTextDocument,
  isHydraConfigured,
  type HydraTextDocument,
} from "~/server/clients/hydradb";

// What one of the user's agents concluded for another: the answer to an
// ask_agent question, or the result of a handoff. Each is one app-knowledge
// document in the user's own HydraDB collection, so every other agent's
// recall can surface it under the name of the agent it came from (see
// shared-recall.ts). Nothing is written to Neon, and an agent's private
// bucket memories are never copied here: only what it chose to say.

export const AGENT_EXCHANGE_ENTITY = "agent_exchange";
const ID_PREFIX = "agx_";
const TEXT_MAX = 6000;
const QUESTION_MAX = 1500;
const TITLE_MAX = 160;

export type AgentExchange = {
  kind: "consult" | "handoff";
  // The agent that answered or did the work.
  agent: { id: string; name: string };
  // The agent that asked.
  from: { id: string; name: string };
  question: string;
  answer: string;
  at: Date;
  // Stable per handoff, so a retried write replaces itself.
  key?: string;
};

function clip(text: string, max: number): string {
  const t = text.trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

function stamp(at: Date): string {
  return `${moment.utc(at).format("YYYY-MM-DD HH:mm")} UTC`;
}

// The answering agent's conversation id rides in the document id, so a
// search hit can be traced to its agent without trusting returned metadata.
export function agentExchangeHydraId(agentId: string, key?: string): string {
  return `${ID_PREFIX}${agentId}_${key ?? randomUUID()}`;
}

export function agentIdFromExchangeId(
  sourceId: string | undefined,
): string | null {
  if (!sourceId?.startsWith(ID_PREFIX)) return null;
  const rest = sourceId.slice(ID_PREFIX.length);
  const cut = rest.indexOf("_");
  const agentId = cut === -1 ? rest : rest.slice(0, cut);
  return agentId.length > 0 ? agentId : null;
}

export function renderAgentExchange(exchange: AgentExchange): HydraTextDocument {
  const { agent, from, kind, at } = exchange;
  const title = clip(
    kind === "handoff"
      ? `${agent.name} finished work for ${from.name} (${stamp(at)})`
      : `${agent.name} answered ${from.name} (${stamp(at)})`,
    TITLE_MAX,
  );
  const header =
    kind === "handoff"
      ? `${agent.name}, one of the user's agents, finished work handed over by ${from.name}, ${stamp(at)}.`
      : `${agent.name}, one of the user's agents, answered a question from ${from.name}, ${stamp(at)}.`;
  const text = clip(
    [
      header,
      `${kind === "handoff" ? "Brief" : "Question"}: ${clip(exchange.question, QUESTION_MAX)}`,
      `${kind === "handoff" ? "Result" : "Answer"} from ${agent.name}: ${exchange.answer.trim()}`,
    ].join("\n"),
    TEXT_MAX,
  );
  return {
    id: agentExchangeHydraId(agent.id, exchange.key),
    type: "agent_exchange",
    title,
    timestamp: at.toISOString(),
    text,
    additionalMetadata: {
      entity: AGENT_EXCHANGE_ENTITY,
      kind,
      agent: agent.id,
      agent_name: agent.name.slice(0, 80),
      from: from.id,
      from_name: from.name.slice(0, 80),
    },
  };
}

// Fire-and-forget from the caller's side: never throws, so a context-layer
// hiccup can't fail the answer it is recording.
export async function recordAgentExchange(
  instanceId: string,
  exchange: AgentExchange,
): Promise<void> {
  if (!isHydraConfigured()) return;
  if (!exchange.answer.trim()) return;
  try {
    await hydraIngestTextDocument({
      collection: hydraCollectionFor(instanceId),
      source: renderAgentExchange(exchange),
    });
  } catch (error) {
    console.error(
      `[agent-exchange] couldn't record ${exchange.kind} from ${exchange.agent.id} for ${instanceId}: ${
        error instanceof Error ? error.message : "unknown error"
      }`,
    );
  }
}
