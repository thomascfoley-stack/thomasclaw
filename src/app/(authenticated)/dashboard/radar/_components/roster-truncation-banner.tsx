"use client";

import { TriangleAlert } from "lucide-react";
import type { RouterOutputs } from "~/clients/trpc";

type LastRoster = NonNullable<RouterOutputs["radar"]["getReps"]["lastRoster"]>;

// Shown when the latest roster refresh was truncated (e.g. the Apify free
// plan caps the employees search at 25 people per run).
export function RosterTruncationBanner({
  lastRoster,
}: {
  lastRoster: LastRoster;
}) {
  if (!lastRoster.truncationNotice) return null;

  return (
    <div
      role="alert"
      className="border-chart-4/30 bg-chart-4/10 text-foreground flex items-start gap-3 rounded-lg border px-4 py-3 text-sm"
    >
      <TriangleAlert
        className="text-chart-4 mt-0.5 size-4 shrink-0"
        aria-hidden="true"
      />
      <div className="min-w-0 space-y-1">
        <p className="font-medium">{lastRoster.truncationNotice}</p>
        {lastRoster.truncationDetail && (
          <p className="text-muted-foreground">{lastRoster.truncationDetail}</p>
        )}
      </div>
    </div>
  );
}
