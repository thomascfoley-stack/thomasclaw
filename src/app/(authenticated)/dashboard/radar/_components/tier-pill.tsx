import { cn } from "~/lib/utils";
import { TIER_LABELS } from "~/server/radar/config";
import type { Tier } from "~/server/radar/types";

const TIER_CLASSES: Record<Tier, string> = {
  super: "bg-destructive/15 text-destructive border-transparent",
  hot: "bg-chart-4/15 text-chart-4 border-transparent",
  warm: "bg-muted text-muted-foreground border-transparent",
  cooled: "text-muted-foreground border-border border-dashed",
};

export function TierPill({
  tier,
  className,
}: {
  tier: Tier;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap",
        TIER_CLASSES[tier],
        className,
      )}
    >
      {TIER_LABELS[tier]}
    </span>
  );
}
