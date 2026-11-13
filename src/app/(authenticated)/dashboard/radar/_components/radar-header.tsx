"use client";

import type { RouterOutputs } from "~/clients/trpc";
import { ScanStatusLine } from "./scan-status-line";
import { SyncNowButton } from "./sync-now-button";
import { RunScanButton } from "./run-scan-button";

type Summary = RouterOutputs["radar"]["getSummary"];

// Title, the scan status line and the two scan buttons. The takeaway
// sentence moved to the brief strip (docs/radar-redesign-plan.md 5.2).
export function RadarHeader({ summary }: { summary: Summary }) {
  return (
    <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
      <div className="min-w-0 space-y-1.5">
        <h1 className="font-heading text-2xl font-semibold tracking-tight md:text-3xl">
          Competitor Deal Radar
        </h1>
        <ScanStatusLine summary={summary} />
      </div>
      <div className="flex shrink-0 gap-2">
        <SyncNowButton />
        <RunScanButton disabled={!summary.configured.apify} />
      </div>
    </div>
  );
}
