"use client";

import { trpc } from "~/clients/trpc";
import { ErrorBoundary } from "~/components/core/error-boundary";
import { ErrorDisplay } from "~/components/core/error-display";
import { SettingsViewSkeleton } from "./settings-view.skeleton";
import { SlackSenderCard } from "./slack-sender-card";
import { MonitoredRolesCard } from "./monitored-roles-card";
import { ScanDaysCard } from "./scan-days-card";
import { ScanSettingsCard } from "./scan-settings-card";
import { CeoLeadSettingsCard } from "./ceo-lead-settings-card";
import { SchedulingCard } from "./scheduling-card";
import { SignalQualityCard } from "./signal-quality-card";
import { HydraSyncCard } from "./hydra-sync-card";
import { CompetitorsCard } from "./competitors-card";

export function SettingsView() {
  const { data, isLoading, error, refetch } = trpc.radar.getSettings.useQuery(
    undefined,
    { refetchOnMount: "always" },
  );

  if (isLoading) return <SettingsViewSkeleton />;

  if (error || !data) {
    return (
      <ErrorDisplay
        message={error?.message ?? "Couldn't load Radar settings."}
        retryText="Try again"
        onRetry={() => void refetch()}
      />
    );
  }

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:gap-6">
      <ErrorBoundary>
        <CompetitorsCard />
      </ErrorBoundary>
      <ErrorBoundary>
        <SlackSenderCard
          slack={data.slack}
          channelId={data.settings.slackChannelId}
          channelLabel={data.settings.slackChannelLabel}
        />
      </ErrorBoundary>
      <ErrorBoundary>
        <SignalQualityCard />
      </ErrorBoundary>
      <ErrorBoundary>
        <MonitoredRolesCard monitoredRoles={data.settings.monitoredRoles} />
      </ErrorBoundary>
      <ErrorBoundary>
        <ScanDaysCard
          scanDays={data.settings.scanDays}
          nextScanLabel={data.scheduling.nextScanLabel}
        />
      </ErrorBoundary>
      <ErrorBoundary>
        <ScanSettingsCard
          settings={data.settings}
          monthToDateUsd={data.monthToDateUsd}
          apifyConfigured={data.configured.apify}
        />
      </ErrorBoundary>
      <ErrorBoundary>
        <CeoLeadSettingsCard settings={data.settings} />
      </ErrorBoundary>
      <ErrorBoundary>
        <SchedulingCard
          scheduling={data.scheduling}
          configured={data.configured}
        />
      </ErrorBoundary>
      {data.hydra.configured && (
        <ErrorBoundary>
          <HydraSyncCard hydra={data.hydra} />
        </ErrorBoundary>
      )}
    </div>
  );
}
