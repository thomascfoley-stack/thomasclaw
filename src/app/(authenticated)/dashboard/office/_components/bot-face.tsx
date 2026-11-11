"use client";

import {
  AgentAvatar,
  type AgentMood,
} from "~/app/(authenticated)/dashboard/_components/agents/agent-avatar";
import {
  AGENT_COLOR_KEYS,
  AGENT_COLORS,
} from "~/server/api/routers/trustclaw/agent/agent-identity";
import type { BotStatus, OfficeBot } from "./office-model";

const MOOD: Record<BotStatus, AgentMood> = {
  working: "working",
  waiting: "alert",
  blocked: "alert",
  idle: "idle",
  offline: "idle",
  unknown: "idle",
};

// The office carries an agent's colour as a hex (the canvas paints with
// it); the roster's avatar wants the palette key.
function paletteKey(hex: string): string {
  const wanted = hex.toLowerCase();
  return (
    AGENT_COLOR_KEYS.find(
      (key) => AGENT_COLORS[key].toLowerCase() === wanted,
    ) ?? "gray"
  );
}

// An agent's own character (its owl, simple shape or icon) wherever the
// office shows it outside the map. Bots without a look render nothing.
export function BotFace({
  bot,
  size = 20,
  className,
}: {
  bot: Pick<OfficeBot, "id" | "status" | "look">;
  size?: number;
  className?: string;
}) {
  if (!bot.look) return null;
  return (
    <AgentAvatar
      color={paletteKey(bot.look.color)}
      look={bot.look.look}
      size={size}
      mood={MOOD[bot.status]}
      seed={bot.id}
      className={className}
    />
  );
}
