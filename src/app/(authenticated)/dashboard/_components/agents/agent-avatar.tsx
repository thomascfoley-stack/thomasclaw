import type { CSSProperties } from "react";
import { cn } from "~/lib/utils";
import {
  agentColor,
  agentShape,
  type AgentShape,
} from "~/server/api/routers/trustclaw/agent/agent-identity";

const SHAPES: Record<AgentShape, CSSProperties> = {
  blob: { borderRadius: "42% 58% 55% 45% / 55% 45% 58% 42%" },
  circle: { borderRadius: "50%" },
  tile: { borderRadius: "28%", transform: "rotate(-8deg)" },
  drop: { borderRadius: "50% 50% 50% 14%" },
  hex: {
    clipPath: "polygon(25% 4%, 75% 4%, 100% 50%, 75% 96%, 25% 96%, 0 50%)",
  },
};

interface AgentAvatarProps {
  color: string | null | undefined;
  shape: string | null | undefined;
  size?: number;
  className?: string;
}

// An agent's character: a coloured shape with two eyes. The colour is the
// agent's own (data, picked by the user), not a theme colour.
export function AgentAvatar({
  color,
  shape,
  size = 34,
  className,
}: AgentAvatarProps) {
  const eye = {
    width: Math.max(2, Math.round(size * 0.11)),
    height: Math.max(5, Math.round(size * 0.27)),
  };
  return (
    <span
      aria-hidden="true"
      className={cn("flex shrink-0 items-center justify-center", className)}
      style={{
        width: size,
        height: size,
        gap: Math.max(2, Math.round(size * 0.11)),
        backgroundColor: agentColor(color),
        ...SHAPES[agentShape(shape)],
      }}
    >
      <span className="rotate-12 rounded-full bg-white" style={eye} />
      <span className="rotate-12 rounded-full bg-white" style={eye} />
    </span>
  );
}
