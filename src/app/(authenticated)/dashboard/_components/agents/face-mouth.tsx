import type { FaceMouth as FaceMouthArt } from "./face-art";

const INSIDE = "#5B1F2E";
const round = (value: number) => Math.round(value * 100) / 100;

interface FaceMouthProps {
  // A document-unique id for the open mouth's clip.
  id: string;
  mouth: FaceMouthArt;
}

// The mouth in its two states, which globals.css fades between: a closed
// smile (face-smile) and an open grin with a tongue (face-grin).
export function FaceMouth({ id, mouth }: FaceMouthProps) {
  const { y, w, ink } = mouth;
  const left = round(50 - w);
  const right = round(50 + w);
  const dip = round(y + w * 0.9);
  const smile =
    mouth.shape === "cat"
      ? `M${left} ${y}Q${round(50 - w / 2)} ${dip} 50 ${y}Q${round(50 + w / 2)} ${dip} ${right} ${y}`
      : `M${left} ${y}Q50 ${dip} ${right} ${y}`;
  const depth = Math.min(w * 1.5, 9.5);
  const floor = round(y + depth);
  const open = `M${left} ${y}Q50 ${round(y + w * 0.3)} ${right} ${y}Q${round(50 + w * 0.92)} ${floor} 50 ${round(floor + 0.4)}Q${round(50 - w * 0.92)} ${floor} ${left} ${y}Z`;

  return (
    <g>
      <path
        className="face-smile"
        d={smile}
        fill="none"
        stroke={ink}
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <g className="face-grin">
        <clipPath id={id}>
          <path d={open} />
        </clipPath>
        <path d={open} fill={INSIDE} />
        <g clipPath={`url(#${id})`}>
          {mouth.tongue && (
            <ellipse
              cx="50"
              cy={round(floor + 0.6)}
              rx={round(w * 0.66)}
              ry={round(depth * 0.42)}
              fill={mouth.tongue}
            />
          )}
          {mouth.teeth && (
            <rect
              x={left}
              y={round(y - 1)}
              width={round(w * 2)}
              height={round(depth * 0.3 + 1)}
              fill="#fff"
            />
          )}
        </g>
        <path
          d={open}
          fill="none"
          stroke={ink}
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
      </g>
    </g>
  );
}
