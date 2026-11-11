// What makes a chat an agent in the roster: a character (colour + shape), a
// role, standing instructions, and a heartbeat. Pure, shared with the UI.

export const AGENT_COLORS = {
  pink: "#D4537E",
  blue: "#378ADD",
  green: "#1D9E75",
  red: "#E24B4A",
  amber: "#EF9F27",
  purple: "#7F77DD",
  coral: "#D85A30",
  gray: "#888780",
} as const;
export type AgentColor = keyof typeof AGENT_COLORS;
export const AGENT_COLOR_KEYS = Object.keys(AGENT_COLORS) as [
  AgentColor,
  ...AgentColor[],
];

export const AGENT_SHAPES = ["blob", "circle", "tile", "drop", "hex"] as const;
export type AgentShape = (typeof AGENT_SHAPES)[number];

export function agentColor(key: string | null | undefined): string {
  return AGENT_COLORS[(key ?? "") as AgentColor] ?? AGENT_COLORS.gray;
}

export function agentShape(key: string | null | undefined): AgentShape {
  return AGENT_SHAPES.find((shape) => shape === key) ?? "blob";
}

// "Lena · EA" when there is a role, else the name alone.
export function agentLabel(name: string, role: string | null | undefined) {
  const trimmed = role?.trim();
  return trimmed ? `${name} · ${trimmed}` : name;
}

export const HEARTBEAT_JOB_KIND = "agent_heartbeat";
// Hourly on the hour, 8am to 5pm, Monday to Friday, in the agent's timezone.
export const DEFAULT_HEARTBEAT_EXPRESSION = "0 8-17 * * 1-5";
// What a heartbeat replies when nothing needs the user. Such a reply is
// hidden, so quiet checks don't fill the agent's thread.
export const HEARTBEAT_OK = "HEARTBEAT_OK";

export function isQuietHeartbeat(reply: string): boolean {
  return reply.trim().replace(/[.!\s]+$/, "") === HEARTBEAT_OK;
}

export function buildHeartbeatPrompt(agent: {
  name: string;
  role: string | null;
  instructions: string | null;
  // Titles already waiting in the user's inbox from this agent.
  openFlags?: string[];
}): string {
  const open = agent.openFlags ?? [];
  return [
    `<agent-heartbeat>`,
    `This is your own periodic check as ${agentLabel(agent.name, agent.role)}. Nobody asked for it and the user is not here.`,
    agent.instructions?.trim()
      ? `Your standing instructions:\n${agent.instructions.trim()}`
      : `You have no standing instructions yet, so check only what your recent work in this thread says you are responsible for.`,
    `Look at what you are responsible for using your read tools and memory. You may prepare drafts. You cannot send, post, schedule, save or delete anything in a heartbeat.`,
    open.length > 0
      ? `Already waiting on the user from you (don't flag these again):\n${open.map((title) => `- ${title}`).join("\n")}`
      : null,
    `For each thing that needs the user (a decision, an approval, a reply only they can give, something that broke), call flag_for_user once with a short title and the detail they need. Don't flag something you already flagged that is still open, and don't flag routine status.`,
    `If nothing needs the user, reply with exactly ${HEARTBEAT_OK} and nothing else. If you flagged something, reply with one or two sentences saying what you found.`,
    `</agent-heartbeat>`,
  ]
    .filter(Boolean)
    .join("\n\n");
}
