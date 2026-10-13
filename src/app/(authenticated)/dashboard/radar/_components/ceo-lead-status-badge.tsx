import { cn } from "~/lib/utils";
import { CEO_LEAD_STATUS_LABELS } from "~/server/radar/config";
import type { CeoLeadStatus } from "~/server/radar/types";

const STATUS_CLASSES: Record<CeoLeadStatus, string> = {
  queued: "bg-muted text-muted-foreground border-transparent",
  digging: "bg-chart-4/15 text-chart-4 border-transparent",
  corroborated: "bg-destructive/15 text-destructive border-transparent",
  none_found: "text-muted-foreground border-border",
  expired: "text-muted-foreground border-border border-dashed",
};

export function CeoLeadStatusBadge({
  status,
  className,
}: {
  status: CeoLeadStatus;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap",
        STATUS_CLASSES[status],
        className,
      )}
    >
      {CEO_LEAD_STATUS_LABELS[status]}
    </span>
  );
}
