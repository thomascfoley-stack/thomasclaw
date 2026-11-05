"use client";

import { trpc } from "~/clients/trpc";
import { ErrorBoundary } from "~/components/core/error-boundary";
import { ErrorDisplay } from "~/components/core/error-display";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { CampaignsView } from "./campaigns-view";
import { LanesView } from "./lanes-view";
import { LedgerView } from "./ledger-view";
import { RunsView } from "./runs-view";
import { SdrHeader } from "./sdr-header";
import { SdrPageSkeleton } from "./sdr-page.skeleton";
import { SettingsView } from "./settings-view";
import { SetupChecklist } from "./setup-checklist";

export function SdrPageClient() {
  const { data, isLoading, error, refetch } = trpc.sdr.getOverview.useQuery(
    undefined,
    {
      refetchOnMount: "always",
      refetchInterval: (query) =>
        query.state.data?.lanes.some((l) => l.running) ? 10_000 : 60_000,
    },
  );

  if (isLoading) return <SdrPageSkeleton />;
  if (error || !data) {
    return (
      <ErrorDisplay
        message={error?.message ?? "Couldn't load the SDR."}
        retryText="Try again"
        onRetry={() => void refetch()}
      />
    );
  }

  return (
    <div className="mx-auto w-full max-w-6xl space-y-4 p-4 md:space-y-6 md:p-6">
      <SdrHeader overview={data} />
      <SetupChecklist overview={data} />

      <Tabs defaultValue="lanes" className="gap-4">
        <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
          <TabsList className="w-max sm:w-fit">
            <TabsTrigger value="lanes" className="px-3">
              Lanes
            </TabsTrigger>
            <TabsTrigger value="campaigns" className="px-3">
              Campaigns
            </TabsTrigger>
            <TabsTrigger value="runs" className="px-3">
              Runs
            </TabsTrigger>
            <TabsTrigger value="ledger" className="px-3">
              Ledger
            </TabsTrigger>
            <TabsTrigger value="settings" className="px-3">
              Settings
            </TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="lanes">
          <ErrorBoundary>
            <LanesView overview={data} />
          </ErrorBoundary>
        </TabsContent>
        <TabsContent value="campaigns">
          <ErrorBoundary>
            <CampaignsView overview={data} />
          </ErrorBoundary>
        </TabsContent>
        <TabsContent value="runs">
          <ErrorBoundary>
            <RunsView />
          </ErrorBoundary>
        </TabsContent>
        <TabsContent value="ledger">
          <ErrorBoundary>
            <LedgerView />
          </ErrorBoundary>
        </TabsContent>
        <TabsContent value="settings">
          <ErrorBoundary>
            <SettingsView overview={data} />
          </ErrorBoundary>
        </TabsContent>
      </Tabs>
    </div>
  );
}
