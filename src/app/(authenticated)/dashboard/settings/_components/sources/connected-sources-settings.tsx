"use client";

import { Plug, ShieldCheck } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { ErrorDisplay } from "~/components/core/error-display";
import { Card, CardContent } from "~/components/ui/card";
import { ChatHistoryCard } from "./chat-history-card";
import { InventoryList } from "./inventory-list";
import { InventoryListSkeleton } from "./inventory-list.skeleton";
import { SourceCard } from "./source-card";
import { SourceCardSkeleton } from "./source-card.skeleton";

const LIVE_REFETCH_MS = 4_000;

// Connected-app ingestion (Gmail, Calendar, Slack, Fireflies, HubSpot) for
// company accounts. Renders nothing for anyone else.
export function ConnectedSourcesSettings() {
  const sources = trpc.sources.list.useQuery(undefined, {
    refetchOnMount: "always",
    refetchInterval: (query) => {
      const data = query.state.data;
      const busy = data?.sources.some(
        (source) =>
          source.syncing ||
          source.indexing > 0 ||
          source.pendingDeletes > 0 ||
          (!source.shareWithCompany && source.companyCount > 0),
      );
      return busy ? LIVE_REFETCH_MS : false;
    },
  });
  const inventory = trpc.sources.inventory.useQuery(undefined, {
    refetchOnWindowFocus: false,
    retry: false,
  });
  const company = trpc.office.spaces.company.useQuery(undefined, {
    staleTime: 5 * 60_000,
  });
  const companyName = company.data?.member ? company.data.name : null;
  if (!company.data?.member) return null;

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <Plug aria-hidden="true" className="h-4 w-4" />
          Connected sources
        </h2>
        <p className="text-muted-foreground text-sm">
          Choose which connected apps are kept up to date in your memory.
          Nothing is read until you enable a source here.
        </p>
      </header>

      <Card>
        <CardContent className="flex gap-3 text-sm">
          <ShieldCheck
            aria-hidden="true"
            className="text-muted-foreground mt-0.5 size-5 shrink-0"
          />
          <div className="space-y-2">
            <p className="font-medium">
              Read-only, incremental, and always yours to stop.
            </p>
            <p className="text-muted-foreground">
              Each source is read through your own Composio connection with a
              fixed list of read actions, deduplicated by the provider’s ids,
              and indexed in HydraDB as untrusted source text. Edits and
              deletions are picked up on the next sync; a revoked connection
              stops monitoring and removes what was indexed. Nothing here sends,
              drafts, or schedules anything.
            </p>
          </div>
        </CardContent>
      </Card>

      <section className="space-y-3">
        <h3 className="text-sm font-medium">Monitored sources</h3>
        {sources.error ? (
          <ErrorDisplay
            message="Monitored sources could not be loaded."
            retryText="Retry"
            onRetry={() => void sources.refetch()}
          />
        ) : !sources.data ? (
          <div className="grid gap-4 md:grid-cols-2">
            <SourceCardSkeleton />
            <SourceCardSkeleton />
          </div>
        ) : sources.data.sources.length === 0 ? (
          <Card>
            <CardContent className="space-y-1 py-6 text-center">
              <p className="font-medium">No sources monitored yet</p>
              <p className="text-muted-foreground text-sm">
                {sources.data.hydraConfigured
                  ? "Enable one from the connections below."
                  : "HydraDB is not configured on this deployment, so sources cannot be indexed."}
              </p>
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {sources.data.sources.map((source) => (
              <SourceCard
                key={source.id}
                source={source}
                companyName={companyName}
              />
            ))}
          </div>
        )}
        <ChatHistoryCard />
      </section>

      <section className="space-y-3">
        <div className="space-y-1">
          <h3 className="text-sm font-medium">Connections</h3>
          <p className="text-muted-foreground text-sm">
            What each Composio connection can be read for, straight from the
            live catalog. Supported means an adapter exists; limited means read
            actions exist but no adapter yet; unavailable means the toolkit
            exposes no reads.
          </p>
        </div>
        {inventory.error ? (
          <ErrorDisplay
            message={
              inventory.error.data?.code === "PRECONDITION_FAILED"
                ? inventory.error.message
                : "Connections could not be inventoried."
            }
            retryText="Retry"
            onRetry={() => void inventory.refetch()}
          />
        ) : !inventory.data ? (
          <InventoryListSkeleton />
        ) : (
          <InventoryList
            inventory={inventory.data}
            hydraConfigured={sources.data?.hydraConfigured ?? true}
          />
        )}
      </section>
    </div>
  );
}
