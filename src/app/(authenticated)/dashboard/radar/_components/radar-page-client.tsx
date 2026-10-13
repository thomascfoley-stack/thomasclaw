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
import { AccountsView } from "./accounts-view";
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
      <RadarHeader summary={data} window={params.window} />

      <NotConfiguredBanner configured={data.configured} />
      <SlackStatusBanner
        slack={data.slack}
        onOpenSettings={() => update({ view: "settings" })}
      />

      <Tabs
        value={params.view}
        onValueChange={(v) => update({ view: parseRadarView(v) })}
        className="gap-4"
      >
        <TabsList className="w-full sm:w-fit">
          <TabsTrigger value="accounts" className="px-3">
            Signals
          </TabsTrigger>
          <TabsTrigger value="reps" className="px-3">
            Reps
          </TabsTrigger>
          <TabsTrigger value="settings" className="px-3">
            Settings
          </TabsTrigger>
        </TabsList>

        <TabsContent value="accounts">
          <ErrorBoundary>
            <AccountsView summary={data} params={params} update={update} />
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
    </div>
  );
}
