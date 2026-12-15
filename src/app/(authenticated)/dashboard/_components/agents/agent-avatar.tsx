"use client";

import type { CSSProperties } from "react";
import { PersonalityAvatar } from "~/app/_components/personality-avatar";
import { cn } from "~/lib/utils";
import {
  agentColor,
  parseAgentLook,
} from "~/server/api/routers/trustclaw/agent/agent-identity";
import { Blob } from "./blob";
import { CustomAvatar } from "./custom-avatar";
import { Face } from "./face";
import { LiveAvatar } from "./live-avatar";
import { Owl } from "./owl";
import { PORTRAIT_RIGS, portraitSrc } from "./portraits";

export type AgentMood = "idle" | "working" | "alert";

// A stable 0-4s offset per agent, so a roster of owls doesn't blink and
// bob in unison.
function delayFor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) % 4000;
  }
  return `-${hash}ms`;
}

interface AgentAvatarProps {
  color: string | null | undefined;
  // The stored look: "face:<key>", "portrait:<key>", "custom:<id>", an owl's
  // outfit, "blob:<shape>" or "icon:<key>" (see parseAgentLook).
  look: string | null | undefined;
  size?: number;
  // What the agent is doing: working flaps, alert hops.
  mood?: AgentMood;
  // Anything stable per agent (its id); offsets its animation.
  seed?: string;
  className?: string;
}

// An agent's character: one of the cast, drawn or painted, a picture the user
// uploaded, an owl in its colour and outfit, a simple coloured shape, or one of
// the app's avatar icons. All react to the agent's state; the motion lives in globals.css (.agent-char, .agent-face)
// and stops under reduced motion.
export function AgentAvatar({
  color,
  look,
  size = 34,
  mood = "idle",
  seed = "",
  className,
}: AgentAvatarProps) {
  const parsed = parseAgentLook(look);
  const delay = delayFor(seed);
  const style: CSSProperties & { "--agent-delay": string } = {
    width: size,
    height: size,
    "--agent-delay": delay,
  };
  return (
    <span
      aria-hidden="true"
      data-mood={mood}
      className={cn(
        "agent-char shrink-0 items-center justify-center overflow-visible",
        className,
      )}
      style={style}
    >
      {parsed.kind === "face" ? (
        // Drawn larger than its box, as the owl is: ears and horns need
        // headroom in the artwork.
        <Face face={parsed.key} size={Math.round(size * 1.25)} />
      ) : parsed.kind === "portrait" ? (
        <LiveAvatar
          src={portraitSrc(parsed.key)}
          rig={PORTRAIT_RIGS[parsed.key]}
          size={size}
          offset={-parseInt(delay, 10) / 1000}
        />
      ) : parsed.kind === "custom" ? (
        <CustomAvatar
          id={parsed.id}
          size={size}
          offset={-parseInt(delay, 10) / 1000}
        />
      ) : parsed.kind === "icon" ? (
        <span className="agent-icon flex overflow-hidden rounded-[28%]">
          <PersonalityAvatar avatarKey={parsed.key} size={size / 1.1} />
        </span>
      ) : parsed.kind === "blob" ? (
        <Blob color={agentColor(color)} shape={parsed.shape} size={size} />
      ) : (
        // Drawn a little larger than its box: the owl's hat and cane need
        // headroom in the artwork, which would otherwise shrink the bird.
        <Owl
          color={agentColor(color)}
          outfit={parsed.outfit}
          size={Math.round(size * 1.2)}
        />
      )}
    </span>
  );
}
