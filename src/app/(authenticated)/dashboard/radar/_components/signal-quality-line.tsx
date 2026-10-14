"use client";

import { Sparkles } from "lucide-react";
import type { RouterOutputs } from "~/clients/trpc";
import { Badge } from "~/components/ui/badge";
import {
  QUALITY_STRENGTH_LABELS,
  QUALITY_VERDICT_LABELS,
} from "~/server/radar/config";

type Quality = RouterOutputs["radar"]["getFeed"]["items"][number]["quality"];

// The signal-quality verdict on a feed row (docs/competitor-radar.md 4.9):
// strength and reason for signals, the reason for noise, "Unjudged" for rows
// the judge has not decided.
export function SignalQualityLine({
  quality,
  excluded,
}: {
  quality: Quality;
  excluded: boolean;
}) {
  const verdict = quality.verdict ?? (excluded ? null : "unjudged");
  if (!verdict) return null;
  const strength =
    verdict === "signal" && quality.strength
      ? ` · ${QUALITY_STRENGTH_LABELS[quality.strength]}`
      : "";
  const source = quality.source === "llm" ? "judge" : quality.source;
  return (
    <p className="text-muted-foreground flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
      <Badge
        variant={verdict === "signal" ? "default" : "outline"}
        className="gap-1"
      >
        {verdict === "signal" && (
          <Sparkles className="size-3" aria-hidden="true" />
        )}
        {`${QUALITY_VERDICT_LABELS[verdict]}${strength}`}
      </Badge>
      {quality.reason && <span className="min-w-0">{quality.reason}</span>}
      {source && <span className="opacity-70">{`(${source})`}</span>}
    </p>
  );
}
