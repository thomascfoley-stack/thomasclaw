import { cn } from "~/lib/utils";

interface ScoreSparklineProps {
  // Oldest first; null is a week with no scorecard.
  points: Array<{ label: string; value: number | null }>;
  // The highest value the scale reaches (scores are 0-100).
  max?: number;
  className?: string;
}

const BAR = 6;
const GAP = 2;
const HEIGHT = 28;

// A column sparkline of one measure over recent weeks: earlier weeks in
// the de-emphasis ink, the latest in the accent, an empty week as a tick on
// the baseline. Each column has a hover title; the summary is the label.
export function ScoreSparkline({ points, max = 100, className }: ScoreSparklineProps) {
  const width = points.length * (BAR + GAP) - GAP;
  const last = points.length - 1;
  const summary = points
    .map((p) => `${p.label}: ${p.value ?? "no scorecard"}`)
    .join(", ");
  return (
    <svg
      viewBox={`0 0 ${Math.max(width, 1)} ${HEIGHT}`}
      width={Math.max(width, 1)}
      height={HEIGHT}
      role="img"
      aria-label={summary}
      className={cn("shrink-0 overflow-visible", className)}
    >
      {points.map((point, index) => {
        const x = index * (BAR + GAP);
        if (point.value === null) {
          return (
            <g key={point.label}>
              <title>{`${point.label}: no scorecard`}</title>
              <rect x={x} y={0} width={BAR} height={HEIGHT} fill="transparent" />
              <rect
                x={x}
                y={HEIGHT - 2}
                width={BAR}
                height={2}
                rx={1}
                className="fill-muted-foreground/30"
              />
            </g>
          );
        }
        const h = Math.max(2, Math.round((Math.min(point.value, max) / max) * HEIGHT));
        return (
          <g key={point.label}>
            <title>{`${point.label}: ${point.value}`}</title>
            <rect x={x} y={0} width={BAR} height={HEIGHT} fill="transparent" />
            <path
              d={`M${x},${HEIGHT} v${-(h - 2)} q0,-2 2,-2 h${BAR - 4} q2,0 2,2 v${h - 2} z`}
              className={index === last ? "fill-primary" : "fill-muted-foreground/45"}
            />
          </g>
        );
      })}
    </svg>
  );
}
