import { agentBotId, modelGuestStays, OFFICE_TEAMS } from "../app-bots";
import type { OfficeBot } from "../office-bot.schema";
import type { SmokeBreakParticipant } from "./schema";

// Who comes out to the dumpster tonight. The owner's night
// (buildAgentRoster): the user's own agents, up to six, most recently
// active first, each speaking as itself on the user's own model; Claude joins
// as itself, when the user has a key for it, only while the user has fewer
// than three agents. A space's night (buildRoster): Claude plus up to six of
// the seated bots, rotated by day so everyone gets a turn across the week.

export const CLAUDE_PARTICIPANT = {
  id: "model:claude",
  name: "Claude",
  team: "Guests",
  role: "Claude, speaking as itself",
} as const;

export const DEFAULT_CLAUDE_VOICE = "claude-sonnet-5-5";
const MAX_BOTS = 6;
const INSTRUCTIONS_MAX = 1_500;

function hash(value: string): number {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function buildRoster(params: {
  bots: OfficeBot[];
  dayKey: string;
  claudeVoice: string | null;
  // The model every bot speaks on.
  botVoice: string;
}): SmokeBreakParticipant[] {
  const bots = params.bots
    .filter(
      (b) =>
        b.kind === "agent" &&
        b.status !== "offline" &&
        b.status !== "unknown" &&
        !b.id.startsWith("app:chat:") &&
        !b.id.startsWith("app:model:"),
    )
    .sort(
      (a, b) =>
        hash(`${params.dayKey}:${a.id}`) - hash(`${params.dayKey}:${b.id}`),
    )
    .slice(0, MAX_BOTS)
    .map((b) => ({
      id: b.id,
      name: b.name,
      team: b.team,
      role: b.role,
      voice: params.botVoice,
      self: false,
    }));
  return [...claudeGuest(params.claudeVoice), ...bots];
}

export type AgentSpeaker = {
  id: string;
  title: string;
  agentRole: string | null;
  agentInstructions: string | null;
};

function claudeGuest(claudeVoice: string | null): SmokeBreakParticipant[] {
  return claudeVoice
    ? [{ ...CLAUDE_PARTICIPANT, voice: claudeVoice, self: true }]
    : [];
}

// The owner's night. `agents` arrive most recently active first. Standing
// instructions are returned beside the participants, keyed by participant
// id: they shape the persona but are not stored with the night.
export function buildAgentRoster(params: {
  agents: AgentSpeaker[];
  claudeVoice: string | null;
  // The model every agent speaks on.
  botVoice: string;
}): {
  participants: SmokeBreakParticipant[];
  instructions: Map<string, string>;
} {
  const instructions = new Map<string, string>();
  const speakers = params.agents.slice(0, MAX_BOTS).map((agent) => {
    const id = agentBotId(agent.id);
    const standing = agent.agentInstructions?.trim();
    if (standing) instructions.set(id, standing.slice(0, INSTRUCTIONS_MAX));
    const role = agent.agentRole?.trim();
    return {
      id,
      name: agent.title,
      team: OFFICE_TEAMS.agents,
      role: role === undefined || role === "" ? null : role,
      voice: params.botVoice,
      self: false,
    };
  });
  return {
    participants: [
      ...speakers,
      ...(modelGuestStays(params.agents.length)
        ? claudeGuest(params.claudeVoice)
        : []),
    ],
    instructions,
  };
}
