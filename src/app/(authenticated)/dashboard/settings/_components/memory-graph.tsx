"use client";

import { Network, TriangleAlert } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { EmptyState } from "~/components/core/empty-state";
import { EntityGraph } from "~/components/core/entity-graph";
import { ErrorDisplay } from "~/components/core/error-display";
import { MemoryGraphSkeleton } from "./memory-graph.skeleton";

export function MemoryGraph() {
  const { data, isLoading, error, refetch } =
    trpc.trustclaw.getHydraGraph.useQuery(
      { limit: 200 },
      { refetchOnMount: "always" },
    );

  if (error) {
    return (
      <ErrorDisplay
        message="Failed to load the memory graph"
        retryText="Try again"
        onRetry={() => void refetch()}
      />
    );
  }

  if (isLoading || !data) return <MemoryGraphSkeleton />;

  // No HydraDB on this deploy - say so plainly rather than showing an empty
  // canvas that looks like "you have no memories".
  if (data.status === "disabled") {
    return (
      <EmptyState
        icon={Network}
        title="Context graph is off"
        description="Set HYDRADB_API_KEY and HYDRADB_DATABASE to turn on the HydraDB context layer."
      />
    );
  }

  // Configured but unreachable. This is the case the agent's own code hides
  // on purpose (recall fails silently), so it is worth being loud about here.
  if (data.status === "error") {
    return (
      <div
        role="alert"
        className="border-destructive/40 bg-destructive/5 flex items-start gap-2 rounded-lg border p-3"
      >
        <TriangleAlert
          className="text-destructive mt-0.5 size-4 shrink-0"
          aria-hidden="true"
        />
        <div className="min-w-0 space-y-1">
          <p className="text-foreground text-sm font-medium">
            HydraDB is configured but not answering
          </p>
          <p className="text-muted-foreground text-sm break-words">
            {data.message}
          </p>
          <p className="text-muted-foreground text-xs">
            Memory still works - it falls back to the local vector store - but
            nothing is reaching the context layer.
          </p>
        </div>
      </div>
    );
  }

  if (data.nodes.length === 0) {
    return (
      <EmptyState
        icon={Network}
        title="No connections yet"
        description="HydraDB is connected. Once your agent remembers related things, or you add knowledge sources below, they'll appear here as a graph."
      />
    );
  }

  return <EntityGraph data={data} />;
}
