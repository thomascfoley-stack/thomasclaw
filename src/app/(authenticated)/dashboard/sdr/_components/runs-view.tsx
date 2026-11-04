"use client";

import { useState } from "react";
import { trpc } from "~/clients/trpc";
import { EmptyState } from "~/components/core/empty-state";
import { ErrorDisplay } from "~/components/core/error-display";
import { Button } from "~/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { Spinner } from "~/components/ui/spinner";
import { ListChecks } from "lucide-react";
import { sdrLaneSchema, type SdrLaneId } from "~/server/sdr/types";
import { RunRow } from "./run-row";
import { RunsListSkeleton } from "./runs-list.skeleton";
import { LANE_ORDER, LANE_SHORT, SDR_RUNS_INPUT } from "./sdr-format";

export function RunsView() {
  const [lane, setLane] = useState<SdrLaneId | null>(null);
  const input = lane ? { ...SDR_RUNS_INPUT, lane } : SDR_RUNS_INPUT;
  const {
    data,
    isLoading,
    error,
    refetch,
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
  } = trpc.sdr.getRuns.useInfiniteQuery(input, {
    getNextPageParam: (last) => last.nextCursor,
    refetchInterval: 30_000,
  });

  const runs = data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div className="space-y-4">
      <Select
        value={lane ?? "all"}
        onValueChange={(v) => {
          const parsed = sdrLaneSchema.safeParse(v);
          setLane(parsed.success ? parsed.data : null);
        }}
      >
        <SelectTrigger className="w-full sm:w-56" aria-label="Lane">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All lanes</SelectItem>
          {LANE_ORDER.map((l) => (
            <SelectItem key={l} value={l}>
              {LANE_SHORT[l]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {isLoading ? (
        <RunsListSkeleton />
      ) : error ? (
        <ErrorDisplay
          message={error.message}
          retryText="Try again"
          onRetry={() => void refetch()}
        />
      ) : runs.length === 0 ? (
        <EmptyState
          icon={ListChecks}
          title="No runs yet"
          description="Start a dry run from a lane to see its report here."
        />
      ) : (
        <div className="space-y-2">
          {runs.map((run) => (
            <RunRow
              key={run.id}
              run={run}
              laneLabel={
                LANE_SHORT[
                  sdrLaneSchema.catch("email_outbound").parse(run.lane)
                ]
              }
            />
          ))}
          {hasNextPage ? (
            <Button
              variant="outline"
              className="min-h-11 w-full sm:min-h-9 sm:w-auto"
              disabled={isFetchingNextPage}
              onClick={() => void fetchNextPage()}
            >
              {isFetchingNextPage ? <Spinner /> : null}
              Older runs
            </Button>
          ) : null}
        </div>
      )}
    </div>
  );
}
