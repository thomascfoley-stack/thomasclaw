import { cn } from "~/lib/utils";
import { TRIAGE_BAND_LABELS } from "~/server/radar/config";
import type { TriageBand } from "~/server/radar/types";

// Three bars, filled 3/2/1 for Act now / Worth a look / Watch, in the tier
// tokens (docs/radar-redesign-plan.md 4.2). Always paired with its label or
// an aria-label: never color alone.
const FILLED: Record<TriageBand, number> = { act: 3, look: 2, watch: 1 };
const TONE: Record<TriageBand, string> = {
  act: "bg-destructive",
  look: "bg-chart-4",
  watch: "bg-muted-foreground",
};

export function BandGlyph({
  band,
  className,
}: {
  band: TriageBand;
  className?: string;
}) {
  return (
    <span
      role="img"
      aria-label={TRIAGE_BAND_LABELS[band]}
      title={TRIAGE_BAND_LABELS[band]}
      className={cn("inline-flex h-4 shrink-0 items-end gap-0.5", className)}
    >
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          aria-hidden="true"
          className={cn(
            "w-1 rounded-sm",
            i === 0 ? "h-2" : i === 1 ? "h-3" : "h-4",
            i < FILLED[band] ? TONE[band] : "bg-border",
          )}
        />
      ))}
    </span>
  );
}
