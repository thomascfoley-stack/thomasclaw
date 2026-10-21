"use client";

import { useEffect, useRef } from "react";
import { MessagesSquare } from "lucide-react";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { Spinner } from "~/components/ui/spinner";
import { FEED_FILTER_LABELS, RADAR_WINDOW_LABELS } from "~/server/radar/config";
import { FEED_FILTERS } from "~/server/radar/types";
import {
  RADAR_FEED_ANCHOR_ID,
  parseFeedFilter,
  radarFeedInput,
  type RadarParams,
} from "./radar-format";
import { SignalFeedSkeleton } from "./signal-feed.skeleton";
import { SignalFeedRow } from "./signal-feed-row";

// The Activity view's feed (docs/radar-redesign-plan.md 5.8): judged
// signals by default, or the unjudged, noise and excluded rows to audit the
// quality stage. A company name opens the account sheet.
export function SignalFeed({
  params,
  update,
}: {
  params: RadarParams;
  update: (patch: Partial<RadarParams>) => void;
}) {
  const sentinelRef = useRef<HTMLDivElement>(null);
  const {
    data,
    isLoading,
    error,
    refetch,
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
  } = trpc.radar.getFeed.useInfiniteQuery(radarFeedInput(params), {
    getNextPageParam: (lastPage) => lastPage.nextCursor,
  });

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && hasNextPage && !isFetchingNextPage) {
          void fetchNextPage();
        }
      },
      { rootMargin: "200px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  const items = data?.pages.flatMap((page) => page.items) ?? [];
  const windowLabel = RADAR_WINDOW_LABELS[params.window].label;
  const filterLabels = FEED_FILTER_LABELS[params.feed];

  return (
    <Card id={RADAR_FEED_ANCHOR_ID} className="scroll-mt-4 gap-3 py-4">
      <CardHeader className="gap-3 px-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-1">
            <CardTitle className="text-base">Activity</CardTitle>
            <CardDescription>{`${filterLabels.scope}, ${windowLabel}, newest first.`}</CardDescription>
          </div>
          <Select
            value={params.feed}
            onValueChange={(v) => update({ feed: parseFeedFilter(v) })}
          >
            <SelectTrigger
              className="w-full sm:w-44"
              aria-label="Show which engagements"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {FEED_FILTERS.map((f) => (
                <SelectItem key={f} value={f}>
                  {`Show: ${FEED_FILTER_LABELS[f].button}`}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </CardHeader>
      <CardContent className="px-0">
        {isLoading ? (
          <SignalFeedSkeleton />
        ) : error || !data ? (
          <ErrorDisplay
            message={error?.message ?? "Couldn't load the feed."}
            retryText="Try again"
            onRetry={() => void refetch()}
          />
        ) : items.length === 0 ? (
          <div className="px-4">
            <EmptyState
              icon={MessagesSquare}
              title={`No ${filterLabels.button.toLowerCase()}`}
              description={`${filterLabels.empty} in ${windowLabel}.`}
            />
          </div>
        ) : (
          <>
            <ul className="divide-border divide-y border-t">
              {items.map((item) => (
                <SignalFeedRow
                  key={item.id}
                  item={item}
                  onSelectCompany={(companyId) => update({ companyId })}
                />
              ))}
            </ul>
            <div ref={sentinelRef} aria-hidden="true" />
            {hasNextPage && (
              <div className="flex justify-center px-4 pt-3">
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
