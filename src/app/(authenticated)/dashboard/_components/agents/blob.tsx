import type { CSSProperties } from "react";
import type { AgentShape } from "~/server/api/routers/trustclaw/agent/agent-identity";

const SHAPES: Record<AgentShape, CSSProperties> = {
  blob: { borderRadius: "42% 58% 55% 45% / 55% 45% 58% 42%" },
  circle: { borderRadius: "50%" },
  tile: { borderRadius: "28%", transform: "rotate(-8deg)" },
  drop: { borderRadius: "50% 50% 50% 14%" },
  hex: {
    clipPath: "polygon(25% 4%, 75% 4%, 100% 50%, 75% 96%, 25% 96%, 0 50%)",
  },
};

interface BlobProps {
  color: string;
  shape: AgentShape;
  size: number;
}

// The simple character: a coloured shape with two eyes that blink.
export function Blob({ color, shape, size }: BlobProps) {
  const eye = {
    width: Math.max(2, Math.round(size * 0.11)),
    height: Math.max(5, Math.round(size * 0.27)),
  };
  return (
    <span
      className="flex items-center justify-center"
      style={{
        width: size,
        height: size,
        gap: Math.max(2, Math.round(size * 0.11)),
        backgroundColor: color,
        ...SHAPES[shape],
      }}
    >
      <span className="owl-eye rotate-12 rounded-full bg-white" style={eye} />
      <span className="owl-eye rotate-12 rounded-full bg-white" style={eye} />
    </span>
  );
}
