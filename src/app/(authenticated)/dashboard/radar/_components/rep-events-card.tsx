"use client";

import { History } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { EmptyState } from "~/components/core/empty-state";
import { ErrorDisplay } from "~/components/core/error-display";
import { Button } from "~/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import { Spinner } from "~/components/ui/spinner";
import { RADAR_REP_EVENTS_INPUT } from "./radar-format";
import { RepEventItem } from "./rep-event-item";
import { RepEventsCardSkeleton } from "./rep-events-card.skeleton";

export function RepEventsCard() {
  const {
    data,
    isLoading,
    error,
    refetch,
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
  } = trpc.radar.getRepEvents.useInfiniteQuery(RADAR_REP_EVENTS_INPUT, {
    getNextPageParam: (lastPage) => lastPage.nextCursor,
  });

  if (isLoading) return <RepEventsCardSkeleton />;

  const events = data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <Card className="gap-3 py-4">
      <CardHeader className="px-4">
        <CardTitle className="text-base">Recent roster changes</CardTitle>
        <CardDescription>
          Reps who joined, left, changed role or were changed by hand.
        </CardDescription>
      </CardHeader>
      <CardContent className="px-4">
        {error || !data ? (
          <ErrorDisplay
            message={error?.message ?? "Couldn't load roster changes."}
            retryText="Try again"
            onRetry={() => void refetch()}
          />
        ) : events.length === 0 ? (
          <EmptyState icon={History} title="No roster changes yet" />
        ) : (
          <>
            <ul className="divide-border divide-y">
              {events.map((event) => (
                <RepEventItem key={event.id} event={event} showRep />
              ))}
            </ul>
            {hasNextPage && (
              <div className="flex justify-center pt-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void fetchNextPage()}
                  disabled={isFetchingNextPage}
                >
                  {isFetchingNextPage && <Spinner />}
                  Load more
                </Button>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
