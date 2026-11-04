"use client";

import { Megaphone } from "lucide-react";
import type { RouterOutputs } from "~/clients/trpc";
import { trpc } from "~/clients/trpc";
import { EmptyState } from "~/components/core/empty-state";
import { ErrorDisplay } from "~/components/core/error-display";
import { Card, CardContent } from "~/components/ui/card";
import { CampaignRow } from "./campaign-row";
import { CampaignsListSkeleton } from "./campaigns-list.skeleton";
import { LaunchCampaignDialog } from "./launch-campaign-dialog";

type Overview = RouterOutputs["sdr"]["getOverview"];

// Monaco's campaigns, live: which one each outbound lane feeds, pause or
// resume any, point a lane at one, or launch a new one. Needs the Monaco
// key; every write here is one click by the owner and one ledger row.
export function CampaignsView({ overview }: { overview: Overview }) {
  const enabled = overview.configured.monacoKey;
  const { data, isLoading, error, refetch, isFetching } =
    trpc.sdr.getCampaigns.useQuery(undefined, {
      enabled,
      refetchOnWindowFocus: false,
      retry: false,
      staleTime: 60_000,
    });

  if (!enabled) {
    return (
      <EmptyState
        icon={Megaphone}
        title="Add the Monaco key first"
        description="Campaigns are read live from Monaco with the SDR's own key. Set it under Settings."
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <p className="text-muted-foreground max-w-2xl text-sm">
          Each outbound lane enrols into one Monaco campaign. Pick one here or
          launch a new one; Monaco keeps sending from its own queue, at the
          campaign&apos;s pace, as you.
        </p>
        <LaunchCampaignDialog
          templates={data?.templates ?? []}
          disabled={isLoading || !!error}
        />
      </div>
      {isLoading ? (
        <CampaignsListSkeleton />
      ) : error ? (
        <ErrorDisplay
          message={error.message}
          retryText="Try again"
          onRetry={() => void refetch()}
        />
      ) : !data || data.campaigns.length === 0 ? (
        <EmptyState
          icon={Megaphone}
          title="No active or paused campaigns"
          description="Monaco lists neither draft nor archived campaigns here. Launch one to get started."
        />
      ) : (
        <Card className="gap-0 py-0">
          <CardContent className="divide-y px-0">
            {data.campaigns.map((campaign) => (
              <CampaignRow
                key={campaign.id}
                campaign={campaign}
                busy={isFetching}
              />
            ))}
          </CardContent>
        </Card>
      )}
      {data?.total !== null &&
      data?.total !== undefined &&
      data.total > data.campaigns.length ? (
        <p className="text-muted-foreground text-xs">
          Showing the newest {data.campaigns.length} of {data.total} campaigns.
        </p>
      ) : null}
    </div>
  );
}
