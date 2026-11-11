import { agentBotId, houseModelsStay, OFFICE_TEAMS } from "../app-bots";
import type { OfficeBot } from "../office-bot.schema";
import type { SmokeBreakParticipant } from "./schema";

// Who comes out to the dumpster tonight. The owner's night
// (buildAgentRoster): the user's own agents, up to six, most recently
// active first, each voiced by a house model but speaking as itself; the
// house models (DeepSeek and Kimi, Claude when the user has a key) join as
// themselves only while the user has fewer than three agents. A space's
// night (buildRoster): the house models plus up to six of the seated bots,
// rotated by day so everyone gets a turn across the week.

export const MODEL_PARTICIPANTS = {
  deepseek: {
    id: "model:deepseek",
    name: "DeepSeek",
    team: "House models",
    role: "DeepSeek, speaking as itself",
    voice: "house/deepseek",
  },
  kimi: {
    id: "model:kimi",
    name: "Kimi",
    team: "House models",
    role: "Kimi, speaking as itself",
    voice: "house/kimi-k3",
  },
  claude: {
    id: "model:claude",
    name: "Claude",
    team: "House models",
    role: "Claude, speaking as itself",
  },
} as const;

export const DEFAULT_CLAUDE_VOICE = "claude-sonnet-5-5";
const MAX_BOTS = 6;
const INSTRUCTIONS_MAX = 1_500;
export const BOT_VOICE_CANDIDATES = [
  "house/deepseek",
  "house/kimi-k3",
] as const;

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
  // House models available to voice the bots; defaults to all candidates.
  botVoices?: readonly string[];
}): SmokeBreakParticipant[] {
  const voices = params.botVoices?.length
    ? params.botVoices
    : BOT_VOICE_CANDIDATES;
  const models = houseModels(params.claudeVoice);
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
    .map((b, i) => ({
      id: b.id,
      name: b.name,
      team: b.team,
      role: b.role,
      voice: voices[i % voices.length]!,
      self: false,
    }));
  return [...models, ...bots];
}

export type AgentSpeaker = {
  id: string;
  title: string;
  agentRole: string | null;
  agentInstructions: string | null;
};

function houseModels(claudeVoice: string | null): SmokeBreakParticipant[] {
  const models: SmokeBreakParticipant[] = [
    { ...MODEL_PARTICIPANTS.deepseek, self: true },
    { ...MODEL_PARTICIPANTS.kimi, self: true },
  ];
  if (claudeVoice) {
    models.push({
      ...MODEL_PARTICIPANTS.claude,
      voice: claudeVoice,
      self: true,
    });
  }
  return models;
}

// The owner's night. `agents` arrive most recently active first. Standing
// instructions are returned beside the participants, keyed by participant
// id: they shape the persona but are not stored with the night.
export function buildAgentRoster(params: {
  agents: AgentSpeaker[];
  claudeVoice: string | null;
  // House models available to voice the agents; defaults to all candidates.
  botVoices?: readonly string[];
}): {
  participants: SmokeBreakParticipant[];
  instructions: Map<string, string>;
} {
  const voices = params.botVoices?.length
    ? params.botVoices
    : BOT_VOICE_CANDIDATES;
  const instructions = new Map<string, string>();
  const speakers = params.agents.slice(0, MAX_BOTS).map((agent, i) => {
    const id = agentBotId(agent.id);
    const standing = agent.agentInstructions?.trim();
    if (standing) instructions.set(id, standing.slice(0, INSTRUCTIONS_MAX));
    const role = agent.agentRole?.trim();
    return {
      id,
      name: agent.title,
      team: OFFICE_TEAMS.agents,
      role: role === undefined || role === "" ? null : role,
      voice: voices[i % voices.length]!,
      self: false,
    };
  });
  return {
    participants: [
      ...speakers,
      ...(houseModelsStay(params.agents.length)
        ? houseModels(params.claudeVoice)
        : []),
    ],
    instructions,
  };
}
