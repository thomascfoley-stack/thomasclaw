"use client";

import { CalendarClock, History } from "lucide-react";
import type { RouterOutputs } from "~/clients/trpc";
import { Badge } from "~/components/ui/badge";
import { Spinner } from "~/components/ui/spinner";
import { plural } from "./radar-format";

type Summary = RouterOutputs["radar"]["getSummary"];

// One quiet line under the title (docs/radar-redesign-plan.md 5.2): the
// clock every number on the page uses, the next scan, and what the last
// scan inserted. A running scan replaces the counts with a badge.
export function ScanStatusLine({ summary }: { summary: Summary }) {
  if (summary.activeScan) {
    return (
      <div className="text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
        <Badge variant="secondary" className="gap-1.5">
          <Spinner size="sm" />
          {summary.activeScan.kind === "roster"
            ? "Refreshing roster"
            : "Scanning"}
        </Badge>
        {summary.asOfLabel && (
          <span className="inline-flex items-center gap-1.5">
            <History className="size-3.5 shrink-0" aria-hidden="true" />
            {`Last scan ${summary.asOfLabel}`}
          </span>
        )}
      </div>
    );
  }

  return (
    <div className="text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
      <span className="inline-flex items-center gap-1.5">
        <History className="size-3.5 shrink-0" aria-hidden="true" />
        {summary.asOfLabel
          ? `Last scan ${summary.asOfLabel}`
          : "No completed scan yet"}
      </span>
      <span className="inline-flex items-center gap-1.5">
        <CalendarClock className="size-3.5 shrink-0" aria-hidden="true" />
        {`Next ${summary.nextScanLabel}`}
      </span>
      {summary.lastScan && summary.asOf && (
        <span className="tabular-nums">
          {plural(
            summary.lastScan.signalsInserted,
            "new signal",
            "new signals",
          )}
        </span>
      )}
    </div>
  );
}
