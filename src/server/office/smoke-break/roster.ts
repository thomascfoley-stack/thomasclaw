import { OFFICE_TEAMS } from "../app-bots";
import type { OfficeBot } from "../office-bot.schema";
import type { SmokeBreakParticipant } from "./schema";

// Who comes out to the dumpster tonight: the house models as themselves
// (DeepSeek and Kimi, Claude when the user has a key), plus up to six of
// the office's own agents, voiced by the house models and rotated by day
// so everyone gets a turn across the week. Chat threads stay in: they are
// conversations, not characters.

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
  const models: SmokeBreakParticipant[] = [
    { ...MODEL_PARTICIPANTS.deepseek, self: true },
    { ...MODEL_PARTICIPANTS.kimi, self: true },
  ];
  if (params.claudeVoice) {
    models.push({
      ...MODEL_PARTICIPANTS.claude,
      voice: params.claudeVoice,
      self: true,
    });
  }
  const bots = params.bots
    .filter(
      (b) =>
        b.kind === "agent" &&
        b.status !== "offline" &&
        b.status !== "unknown" &&
        b.team !== OFFICE_TEAMS.chats &&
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
