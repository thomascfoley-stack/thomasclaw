"use client";

import { Network, TriangleAlert } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { EntityGraph } from "~/components/core/entity-graph";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import { Skeleton } from "~/components/ui/skeleton";

// What HydraDB extracted from everything the space holds: the people,
// accounts and things its members' material has in common.
export function SpaceGraphCard({ spaceId }: { spaceId: string }) {
  const { data, isLoading, error, refetch } =
    trpc.office.spaces.getGraph.useQuery(
      { spaceId, limit: 200 },
      { refetchOnMount: "always" },
    );
  return (
    <Card className="gap-3 py-4">
      <CardHeader className="px-4">
        <CardTitle className="flex items-center gap-2 text-sm tracking-wide uppercase">
          <Network className="size-4" />
          Space graph
        </CardTitle>
      </CardHeader>
      <CardContent className="px-4 text-sm">
        {isLoading || (!data && !error) ? (
          <Skeleton className="h-[220px] w-full rounded-lg" />
        ) : error ? (
          <div className="flex items-center justify-between gap-2">
            <span className="text-muted-foreground text-xs">
              Couldn&apos;t load the graph.
            </span>
            <button
              type="button"
              className="text-xs underline"
              onClick={() => void refetch()}
            >
              Try again
            </button>
          </div>
        ) : data.status === "disabled" ? (
          <p className="text-muted-foreground text-xs">
            Set HYDRADB_API_KEY and HYDRADB_DATABASE to turn on shared memory.
          </p>
        ) : data.status === "error" ? (
          <div className="border-destructive/40 bg-destructive/5 flex items-start gap-2 rounded-lg border p-3">
            <TriangleAlert className="text-destructive mt-0.5 size-4 shrink-0" />
            <p className="text-muted-foreground text-xs break-words">
              HydraDB is configured but not answering: {data.message}
            </p>
          </div>
        ) : data.nodes.length === 0 ? (
          <p className="text-muted-foreground text-xs">
            No connections yet. As members and their bots share, the people
            and accounts they have in common show up here.
          </p>
        ) : (
          <EntityGraph data={data} />
        )}
      </CardContent>
    </Card>
  );
}
