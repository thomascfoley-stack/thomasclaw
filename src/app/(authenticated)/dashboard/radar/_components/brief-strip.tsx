"use client";

import { Info } from "lucide-react";
import type { RouterOutputs } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import { Card, CardContent } from "~/components/ui/card";
import { RADAR_WINDOW_LABELS, TRIAGE_BAND_LABELS } from "~/server/radar/config";
import type { RadarWindow } from "~/server/radar/types";
import { plural } from "./radar-format";

type Queue = RouterOutputs["radar"]["getQueue"];

// The brief strip (docs/radar-redesign-plan.md 5.3): one hero figure, one
// sentence, and the counts with their clock named. Replaces the KPI tiles.
export function BriefStrip({
  queue,
  window,
  onOpenRules,
}: {
  queue: Queue;
  window: RadarWindow;
  onOpenRules: () => void;
}) {
  const parts: string[] = [RADAR_WINDOW_LABELS[window].hint];
  if (window !== "scan" && window !== "all" && queue.asOfLabel) {
    parts.push(`counted back from the ${queue.asOfLabel} scan`);
  }
  parts.push(
    plural(queue.newThisScan, "new signal this scan", "new signals this scan"),
  );
  parts.push(
    `${queue.items.length}${queue.truncated ? "+" : ""} ${
      queue.items.length === 1 ? "account" : "accounts"
    }`,
  );
  parts.push(
    `${queue.counts.look} worth a look · ${queue.counts.watch} to watch`,
  );

  return (
    <Card className="gap-0 py-4 md:py-5">
      <CardContent className="flex flex-col gap-4 px-4 md:flex-row md:items-start md:gap-6 md:px-6">
        <div className="flex shrink-0 items-baseline gap-3 md:flex-col md:items-start md:gap-0">
          <p className="font-heading text-5xl leading-none font-semibold md:text-6xl">
            {queue.counts.act}
          </p>
          <p className="text-muted-foreground text-sm font-medium">
            {TRIAGE_BAND_LABELS.act}
          </p>
        </div>
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex items-start justify-between gap-2">
            <p className="font-heading text-base leading-snug md:text-lg">
              {queue.brief}
            </p>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="How Radar ranks"
              onClick={onOpenRules}
              className="text-muted-foreground hover:text-foreground -mt-1 -mr-2 shrink-0"
            >
              <Info className="size-4" aria-hidden="true" />
            </Button>
          </div>
          <p className="text-muted-foreground text-xs">{parts.join(" · ")}</p>
        </div>
      </CardContent>
    </Card>
  );
}
