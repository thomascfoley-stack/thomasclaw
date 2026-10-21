import { Crown, Sparkles } from "lucide-react";
import { cn } from "~/lib/utils";
import type { ReasonKey } from "~/server/radar/types";

export type ReasonChipData = { key: ReasonKey; text: string };

// Why a row sits where it does (docs/radar-redesign-plan.md 4.3). CEO chips
// carry a crown and an outline in the destructive token; ICP chips the
// primary token; everything else is muted. Text wears text tokens only.
const CEO_KEYS: readonly ReasonKey[] = [
  "ceo_confirmed",
  "ceo_checking",
  "ceo_watch",
];
const ICP_KEYS: readonly ReasonKey[] = ["icp_buyer", "icp_fit"];

function chipClass(key: ReasonKey): string {
  if (CEO_KEYS.includes(key)) {
    return "border-destructive/40 text-foreground";
  }
  if (ICP_KEYS.includes(key)) {
    return "border-primary/40 bg-primary/10 text-foreground";
  }
  if (key === "strong") return "border-border bg-accent/60 text-foreground";
  return "border-border text-muted-foreground";
}

export function ReasonChips({
  reasons,
  max,
  className,
}: {
  reasons: readonly ReasonChipData[];
  max?: number;
  className?: string;
}) {
  const shown = max ? reasons.slice(0, max) : reasons;
  const rest = reasons.length - shown.length;
  if (shown.length === 0) return null;

  return (
    <ul
      className={cn("flex min-w-0 flex-wrap items-center gap-1.5", className)}
    >
      {shown.map((c) => (
        <li
          key={c.key}
          className={cn(
            "inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 text-xs",
            chipClass(c.key),
          )}
        >
          {CEO_KEYS.includes(c.key) && (
            <Crown
              className="text-destructive size-3 shrink-0"
              aria-hidden="true"
            />
          )}
          {c.key === "strong" && (
            <Sparkles className="size-3 shrink-0" aria-hidden="true" />
          )}
          <span className="truncate">{c.text}</span>
        </li>
      ))}
      {rest > 0 && (
        <li className="text-muted-foreground text-xs">{`+${rest} more`}</li>
      )}
    </ul>
  );
}
