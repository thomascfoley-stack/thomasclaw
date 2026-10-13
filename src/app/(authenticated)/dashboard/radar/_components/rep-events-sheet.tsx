"use client";

import { trpc } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "~/components/ui/sheet";
import { Skeleton } from "~/components/ui/skeleton";
import { Spinner } from "~/components/ui/spinner";
import { RADAR_REP_EVENTS_PAGE_SIZE } from "./radar-format";
import { RepEventItem } from "./rep-event-item";

export function RepEventsSheet({
  repId,
  repName,
  open,
  onOpenChange,
}: {
  repId: string;
  repName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const {
    data,
    isLoading,
    error,
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
  } = trpc.radar.getRepEvents.useInfiniteQuery(
    { repId, limit: RADAR_REP_EVENTS_PAGE_SIZE },
    {
      enabled: open,
      getNextPageParam: (lastPage) => lastPage.nextCursor,
    },
  );
  const events = data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-md">
        <SheetHeader>
          <SheetTitle>{`${repName}: history`}</SheetTitle>
          <SheetDescription>
            Every roster change for this rep, newest first.
          </SheetDescription>
        </SheetHeader>
        <div className="px-4 pb-4">
          {isLoading ? (
            <div className="space-y-3">
              {Array.from({ length: 3 }, (_, i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          ) : error ? (
            <p className="text-destructive text-sm">{error.message}</p>
          ) : events.length === 0 ? (
            <p className="text-muted-foreground text-sm">No changes yet.</p>
          ) : (
            <>
              <ul className="divide-border divide-y">
                {events.map((event) => (
                  <RepEventItem key={event.id} event={event} showRep={false} />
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
        </div>
      </SheetContent>
    </Sheet>
  );
}
