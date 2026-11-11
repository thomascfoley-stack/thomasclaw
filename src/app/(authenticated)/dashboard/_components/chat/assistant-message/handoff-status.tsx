import { Check, CircleSlash, TriangleAlert } from "lucide-react";
import { Badge } from "~/components/ui/badge";
import { Spinner } from "~/components/ui/spinner";
import type { HandoffStatus } from "~/server/api/routers/trustclaw/agent/handoff/handoff-status";

const LABELS: Record<HandoffStatus, string> = {
  queued: "Starting",
  running: "Working",
  done: "Done",
  failed: "Failed",
  stopped: "Stopped",
};

interface HandoffStatusBadgeProps {
  status: HandoffStatus;
}

// Where a handoff stands, the same in the chat card and the Work panel.
export function HandoffStatusBadge({ status }: HandoffStatusBadgeProps) {
  if (status === "queued" || status === "running") {
    return (
      <Badge variant="secondary">
        <Spinner />
        {LABELS[status]}
      </Badge>
    );
  }
  if (status === "done") {
    return (
      <Badge variant="outline" className="text-chart-2">
        <Check />
        {LABELS[status]}
      </Badge>
    );
  }
  return (
    <Badge
      variant="outline"
      className={
        status === "failed" ? "text-destructive" : "text-muted-foreground"
      }
    >
      {status === "failed" ? <TriangleAlert /> : <CircleSlash />}
      {LABELS[status]}
    </Badge>
  );
}
