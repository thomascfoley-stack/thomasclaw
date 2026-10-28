"use client";

import { useState } from "react";
import { trpc } from "~/clients/trpc";
import type { RouterOutputs } from "~/clients/trpc";
import { ErrorBoundary } from "~/components/core/error-boundary";
import { RADAR_WINDOW_LABELS } from "~/server/radar/config";
import { radarQueueInput, type RadarParams } from "./radar-format";
import { BriefStrip } from "./brief-strip";
import { BriefStripSkeleton } from "./brief-strip.skeleton";
import { CompetitorPressure } from "./competitor-pressure";
import { FilterBar } from "./filter-bar";
import { QueueList } from "./queue-list";
import { QueueMarkToolbar } from "./queue-mark-toolbar";
import { RadarEmptyState } from "./radar-empty-state";
import { RulesSheet } from "./rules-sheet";
import { ShareBriefDialog } from "./share-brief-dialog";

type Summary = RouterOutputs["radar"]["getSummary"];

// The Queue view (docs/radar-redesign-plan.md 5.1): brief, filters, the
// ranked list, and competitor pressure in a right rail on large screens.
export function QueueView({
  summary,
  params,
  update,
}: {
  summary: Summary;
  params: RadarParams;
  update: (patch: Partial<RadarParams>) => void;
}) {
  const [rulesOpen, setRulesOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const queue = trpc.radar.getQueue.useQuery(radarQueueInput(params), {
    refetchOnMount: "always",
    enabled: summary.asOf !== null,
  });
  const windowLabel = RADAR_WINDOW_LABELS[params.window].label;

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
      {queue.data ? (
        <BriefStrip
          queue={queue.data}
          window={params.window}
          onOpenRules={() => setRulesOpen(true)}
          onShare={() => setShareOpen(true)}
        />
      ) : (
        <BriefStripSkeleton />
      )}

      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <FilterBar
          params={params}
          update={update}
          asOfLabel={summary.asOfLabel}
          showBand
        />
        <QueueMarkToolbar params={params} update={update} />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_18rem] lg:gap-6">
        <ErrorBoundary>
          <QueueList
            params={params}
            update={update}
            selectedCompanyId={params.companyId}
            onSelectCompany={(companyId) => update({ companyId })}
          />
        </ErrorBoundary>
        <ErrorBoundary>
          <CompetitorPressure
            byCompetitor={summary.byCompetitor}
            windowLabel={windowLabel}
            selectedSlug={params.competitorSlug}
            onToggle={(slug) =>
              update({
                competitorSlug: params.competitorSlug === slug ? null : slug,
              })
            }
            defaultOpen={false}
          />
        </ErrorBoundary>
      </div>

      <RulesSheet
        open={rulesOpen}
        onOpenChange={setRulesOpen}
        asOfLabel={summary.asOfLabel}
      />
      <ShareBriefDialog
        open={shareOpen}
        onOpenChange={setShareOpen}
        params={params}
      />
    </div>
  );
}
