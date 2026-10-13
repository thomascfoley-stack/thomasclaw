"use client";

import { CalendarClock, History } from "lucide-react";
import type { RouterOutputs } from "~/clients/trpc";
import type { RadarWindow } from "~/server/radar/types";
import { Badge } from "~/components/ui/badge";
import { Spinner } from "~/components/ui/spinner";
import { buildTakeaway } from "./radar-format";
import { SyncNowButton } from "./sync-now-button";
import { RunScanButton } from "./run-scan-button";

type Summary = RouterOutputs["radar"]["getSummary"];

export function RadarHeader({
  summary,
  window,
}: {
  summary: Summary;
  window: RadarWindow;
}) {
  const takeaway = summary.asOf
    ? buildTakeaway({ window, tiers: summary.tiers })
    : "No completed scan yet. Load the roster, then run the first scan.";

  return (
    <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
      <div className="min-w-0 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="font-heading text-2xl font-bold tracking-tight md:text-3xl">
            Competitor Deal Radar
          </h1>
          {summary.activeScan && (
            <Badge variant="secondary" className="gap-1.5">
              <Spinner size="sm" />
              {summary.activeScan.kind === "roster"
                ? "Refreshing roster"
                : "Scanning"}
            </Badge>
          )}
        </div>
        <p className="text-foreground text-sm md:text-base">{takeaway}</p>
        <div className="text-muted-foreground flex flex-col gap-1 text-xs sm:flex-row sm:flex-wrap sm:gap-x-4">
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
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        <SyncNowButton />
        <RunScanButton disabled={!summary.configured.apify} />
      </div>
    </div>
  );
}
