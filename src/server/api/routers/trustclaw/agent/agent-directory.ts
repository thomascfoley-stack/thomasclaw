// Agents talk to each other by name. Pure helpers shared by the ask_agent
// tool and the chat UI.

export type DirectoryAgent = { id: string; title: string };

export type AgentMatch =
  | { kind: "match"; agent: DirectoryAgent }
  | { kind: "ambiguous"; titles: string[] }
  | { kind: "none" };

// Resolve what the model typed (an id or a name) to one agent: exact id,
// exact name, then a unique partial name. More than one hit is reported
// rather than guessed.
export function matchAgent(
  query: string,
  agents: DirectoryAgent[],
): AgentMatch {
  const wanted = query.trim().toLowerCase();
  if (!wanted) return { kind: "none" };
  const byId = agents.find((agent) => agent.id === query.trim());
  if (byId) return { kind: "match", agent: byId };

  const exact = agents.filter(
    (agent) => agent.title.trim().toLowerCase() === wanted,
  );
  const hits =
    exact.length > 0
      ? exact
      : agents.filter((agent) => agent.title.toLowerCase().includes(wanted));
  if (hits.length === 1 && hits[0]) return { kind: "match", agent: hits[0] };
  if (hits.length > 1) {
    return { kind: "ambiguous", titles: hits.map((agent) => agent.title) };
  }
  return { kind: "none" };
}

const OPEN = /^<agent-message from="([^"]{1,120})">\n?/;
const CLOSE = /\n?<\/agent-message>\s*$/;

// How one agent's question is stored in the other agent's thread, so the
// thread shows who asked.
export function wrapAgentMessage(from: string, message: string): string {
  const name = from.replace(/["<>\n]/g, " ").trim().slice(0, 120) || "Agent";
  return `<agent-message from="${name}">\n${message.trim()}\n</agent-message>`;
}

export function parseAgentMessage(
  text: string,
): { from: string; text: string } | null {
  const open = OPEN.exec(text);
  if (!open?.[1] || !CLOSE.test(text)) return null;
  return {
    from: open[1],
    text: text.slice(open[0].length).replace(CLOSE, ""),
  };
}

const HANDOFF_OPEN = /^<agent-handoff from="([^"]{1,120})">\n?/;
const HANDOFF_CLOSE = /\n?<\/agent-handoff>\s*$/;

// How work one agent hands to another (delegate_to_agent) is stored in the
// receiving agent's thread, so the thread shows who handed it over.
export function wrapHandoffMessage(from: string, brief: string): string {
  const name = from.replace(/["<>\n]/g, " ").trim().slice(0, 120) || "Agent";
  return `<agent-handoff from="${name}">\n${brief.trim()}\n</agent-handoff>`;
}

export function parseHandoffMessage(
  text: string,
): { from: string; text: string } | null {
  const open = HANDOFF_OPEN.exec(text);
  if (!open?.[1] || !HANDOFF_CLOSE.test(text)) return null;
  return {
    from: open[1],
    text: text.slice(open[0].length).replace(HANDOFF_CLOSE, ""),
  };
}
