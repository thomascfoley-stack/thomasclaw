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
import { Label } from "~/components/ui/label";
import { Spinner } from "~/components/ui/spinner";
import { Switch } from "~/components/ui/switch";
import { RADAR_WINDOW_LABELS } from "~/server/radar/config";
import {
  RADAR_FEED_ANCHOR_ID,
  radarFeedInput,
  type RadarParams,
} from "./radar-format";
import { SignalFeedSkeleton } from "./signal-feed.skeleton";
import { SignalFeedRow } from "./signal-feed-row";
import { CompanyFilterChip } from "./company-filter-chip";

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
  const companyName =
    items.find((i) => i.company?.id === params.companyId)?.company?.name ??
    null;
  const windowLabel = RADAR_WINDOW_LABELS[params.window].label;
  const scope = params.companyId
    ? `Signals for ${companyName ?? "this company"}`
    : "Every like and comment on a technical author's post";

  return (
    <Card id={RADAR_FEED_ANCHOR_ID} className="scroll-mt-4 gap-3 py-4">
      <CardHeader className="gap-3 px-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-1">
            <CardTitle className="text-base">Signal feed</CardTitle>
            <CardDescription>{`${scope}, ${windowLabel}, newest first.`}</CardDescription>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Switch
              id="radar-show-excluded"
              checked={params.showExcluded}
              onCheckedChange={(showExcluded) => update({ showExcluded })}
            />
            <Label htmlFor="radar-show-excluded" className="text-sm">
              Show excluded
            </Label>
          </div>
        </div>
        {params.companyId && (
          <CompanyFilterChip
            name={companyName ?? "Selected company"}
            onClear={() => update({ companyId: null })}
          />
        )}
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
              title="No signals"
              description={`No competitor rep engaged with a technical author in the ${windowLabel}.`}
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
