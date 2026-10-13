"use client";

import type { RouterOutputs } from "~/clients/trpc";
import { ErrorBoundary } from "~/components/core/error-boundary";
import { RADAR_WINDOW_LABELS } from "~/server/radar/config";
import { RADAR_FEED_ANCHOR_ID, type RadarParams } from "./radar-format";
import { WindowTabs } from "./window-tabs";
import { IcpToggle } from "./icp-toggle";
import { KpiTiles } from "./kpi-tiles";
import { TierRulesCard } from "./tier-rules-card";
import { CompetitorActivityCard } from "./competitor-activity-card";
import { AccountsSection } from "./accounts-section";
import { CeoLeadsCard } from "./ceo-leads-card";
import { SignalFeed } from "./signal-feed";
import { RadarEmptyState } from "./radar-empty-state";

type Summary = RouterOutputs["radar"]["getSummary"];

export function AccountsView({
  summary,
  params,
  update,
}: {
  summary: Summary;
  params: RadarParams;
  update: (patch: Partial<RadarParams>) => void;
}) {
  const windowLabel = RADAR_WINDOW_LABELS[params.window].label;

  const selectCompany = (companyId: string, showExcluded?: boolean) => {
    update(showExcluded ? { companyId, showExcluded } : { companyId });
    document
      .getElementById(RADAR_FEED_ANCHOR_ID)
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div className="space-y-4 md:space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <WindowTabs
          value={params.window}
          onChange={(window) => update({ window })}
        />
        <IcpToggle
          checked={params.icpOnly}
          onChange={(icpOnly) => update({ icpOnly })}
        />
      </div>

      {summary.asOf === null ? (
        <RadarEmptyState
          apifyConfigured={summary.configured.apify}
          senderSet={summary.slack.status !== "no_sender"}
          onOpenSettings={() => update({ view: "settings" })}
        />
      ) : (
        <>
          <KpiTiles
            tiers={summary.tiers}
            signals={summary.signals}
            windowLabel={windowLabel}
          />

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className="lg:col-span-2">
              <CompetitorActivityCard
                byCompetitor={summary.byCompetitor}
                windowLabel={windowLabel}
              />
            </div>
            <TierRulesCard />
          </div>

          <ErrorBoundary>
            <CeoLeadsCard
              // A lead's engagements may be excluded as non-technical (they
              // still count for a lead): show them in the company's feed.
              onSelectCompany={(id) => selectCompany(id, true)}
            />
          </ErrorBoundary>

          <ErrorBoundary>
            <AccountsSection
              params={params}
              selectedCompanyId={params.companyId}
              onSelectCompany={selectCompany}
            />
          </ErrorBoundary>

          <ErrorBoundary>
            <SignalFeed params={params} update={update} />
          </ErrorBoundary>
        </>
      )}
    </div>
  );
}
