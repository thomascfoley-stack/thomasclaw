// A chat is its own agent: it can carry a personality and a memory bucket.
// Unset (null) follows the instance's defaults, which is what every chat
// created before this did, and what cron and Telegram threads still do.

// Stored on a chat that explicitly uses no personality, since null means
// "follow the default".
export const NO_PERSONALITY = "none";

export type ChatAgentSettings = {
  personalityId: string | null;
  memoryBucket: string | null;
};

export type InstanceAgentDefaults = {
  activePersonalityId: string | null;
  activeMemoryBucket: string;
};

export function resolveChatAgent(
  chat: ChatAgentSettings,
  defaults: InstanceAgentDefaults,
): { personalityId: string | null; memoryBucket: string } {
  const chosen = chat.personalityId ?? defaults.activePersonalityId;
  return {
    personalityId: chosen === NO_PERSONALITY ? null : chosen,
    memoryBucket: chat.memoryBucket ?? defaults.activeMemoryBucket,
  };
}

// What a new chat is stamped with, so later changes to the defaults don't
// change an agent that already exists.
export function stampFromDefaults(
  defaults: InstanceAgentDefaults,
): { personalityId: string; memoryBucket: string } {
  return {
    personalityId: defaults.activePersonalityId ?? NO_PERSONALITY,
    memoryBucket: defaults.activeMemoryBucket,
  };
}
