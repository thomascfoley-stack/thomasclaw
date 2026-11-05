"use client";

import Link from "next/link";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { ErrorDisplay } from "~/components/core/error-display";
import { Button } from "~/components/ui/button";
import { Card, CardContent } from "~/components/ui/card";
import { ChatHistoryCard } from "./chat-history-card";
import { InventoryList } from "./inventory-list";
import { InventoryListSkeleton } from "./inventory-list.skeleton";
import { SourceCard } from "./source-card";
import { SourceCardSkeleton } from "./source-card.skeleton";

const LIVE_REFETCH_MS = 4_000;

export function SourcesPageClient() {
  const sources = trpc.assistant.sources.list.useQuery(undefined, {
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
  const inventory = trpc.assistant.sources.inventory.useQuery(undefined, {
    refetchOnWindowFocus: false,
    retry: false,
  });
  const company = trpc.office.spaces.company.useQuery(undefined, {
    staleTime: 5 * 60_000,
  });
  const companyName = company.data?.member ? company.data.name : null;

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 p-4 sm:p-6 lg:p-8">
      <header className="space-y-3">
        <Button asChild variant="ghost" size="sm" className="-ml-2">
          <Link href="/dashboard/assistant">
            <ArrowLeft aria-hidden="true" className="size-4" />
            Assistant
          </Link>
        </Button>
        <div className="space-y-2">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
            Sources
          </h1>
          <p className="text-muted-foreground text-sm">
            Choose which connected apps the Assistant keeps up with. Nothing is
            read until you enable a source here.
          </p>
        </div>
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
        <h2 className="text-lg font-medium">Monitored sources</h2>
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
              <h3 className="font-medium">No sources monitored yet</h3>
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
          <h2 className="text-lg font-medium">Connections</h2>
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
