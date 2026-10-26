"use client";

import { trpc } from "~/clients/trpc";
import { ErrorBoundary } from "~/components/core/error-boundary";
import { ErrorDisplay } from "~/components/core/error-display";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { useRadarParams } from "./use-radar-params";
import { parseRadarView, radarSummaryInput } from "./radar-format";
import { RadarPageSkeleton } from "./radar-page.skeleton";
import { RadarHeader } from "./radar-header";
import { SlackStatusBanner } from "./slack-status-banner";
import { NotConfiguredBanner } from "./not-configured-banner";
import { ApifyLimitBanner } from "./apify-limit-banner";
import { AccountSheet } from "./account-sheet";
import { ActivityView } from "./activity-view";
import { QueueView } from "./queue-view";
import { RepsView } from "./reps-view";
import { SettingsView } from "./settings-view";

export function RadarPageClient() {
  const { params, update } = useRadarParams();
  const { data, isLoading, error, refetch } = trpc.radar.getSummary.useQuery(
    radarSummaryInput(params),
    {
      refetchOnMount: "always",
      refetchInterval: (query) =>
        query.state.data?.activeScan ? 30_000 : false,
    },
  );

  if (isLoading) return <RadarPageSkeleton />;

  if (error || !data) {
    return (
      <ErrorDisplay
        message={error?.message ?? "Couldn't load Radar."}
        retryText="Try again"
        onRetry={() => void refetch()}
      />
    );
  }

  return (
    <div className="mx-auto w-full max-w-6xl space-y-4 p-4 md:space-y-6 md:p-6">
      <RadarHeader summary={data} />

      <NotConfiguredBanner configured={data.configured} />
      <ApifyLimitBanner apifyBlocked={data.apifyBlocked} />
      <SlackStatusBanner
        slack={data.slack}
        onOpenSettings={() => update({ view: "settings" })}
      />

      <Tabs
        value={params.view}
        onValueChange={(v) => update({ view: parseRadarView(v) })}
        className="gap-4"
      >
        <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
          <TabsList className="w-max sm:w-fit">
            <TabsTrigger value="queue" className="px-3">
              Queue
            </TabsTrigger>
            <TabsTrigger value="activity" className="px-3">
              Activity
            </TabsTrigger>
            <TabsTrigger value="reps" className="px-3">
              Reps
            </TabsTrigger>
            <TabsTrigger value="settings" className="px-3">
              Settings
            </TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="queue">
          <ErrorBoundary>
            <QueueView summary={data} params={params} update={update} />
          </ErrorBoundary>
        </TabsContent>
        <TabsContent value="activity">
          <ErrorBoundary>
            <ActivityView summary={data} params={params} update={update} />
          </ErrorBoundary>
        </TabsContent>
        <TabsContent value="reps">
          <ErrorBoundary>
            <RepsView />
          </ErrorBoundary>
        </TabsContent>
        <TabsContent value="settings">
          <ErrorBoundary>
            <SettingsView />
          </ErrorBoundary>
        </TabsContent>
      </Tabs>

      {/* The one account surface: opened by ?company=<id> over any view, so
          Slack's links land here (docs/radar-redesign-plan.md R6). */}
      <ErrorBoundary>
        <AccountSheet
          companyId={params.companyId}
          params={params}
          onClose={() => update({ companyId: null })}
          update={update}
        />
      </ErrorBoundary>
    </div>
  );
}
