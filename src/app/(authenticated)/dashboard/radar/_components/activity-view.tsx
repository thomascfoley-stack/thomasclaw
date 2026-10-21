"use client";

import type { RouterOutputs } from "~/clients/trpc";
import { ErrorBoundary } from "~/components/core/error-boundary";
import type { RadarParams } from "./radar-format";
import { FilterBar } from "./filter-bar";
import { RadarEmptyState } from "./radar-empty-state";
import { SignalFeed } from "./signal-feed";

type Summary = RouterOutputs["radar"]["getSummary"];

// The Activity view (docs/radar-redesign-plan.md 5.8): the signal feed with
// its audit filters, sharing the window and ICP state with the queue.
export function ActivityView({
  summary,
  params,
  update,
}: {
  summary: Summary;
  params: RadarParams;
  update: (patch: Partial<RadarParams>) => void;
}) {
  if (summary.asOf === null) {
    return (
      <RadarEmptyState
        apifyConfigured={summary.configured.apify}
        senderSet={summary.slack.status !== "no_sender"}
        onOpenSettings={() => update({ view: "settings" })}
      />
    );
  }

  return (
    <div className="space-y-4 md:space-y-6">
      <FilterBar
        params={params}
        update={update}
        asOfLabel={summary.asOfLabel}
        showBand={false}
      />
      <ErrorBoundary>
        <SignalFeed params={params} update={update} />
      </ErrorBoundary>
    </div>
  );
}
