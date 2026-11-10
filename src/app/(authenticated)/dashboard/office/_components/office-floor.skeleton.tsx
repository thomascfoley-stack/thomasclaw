import { Skeleton } from "~/components/ui/skeleton";

// The page's shape while it loads: stat tiles, the map in its frame with
// the toolbar on top, and the side column.
export function OfficeFloorSkeleton() {
  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-4 p-3 md:p-5">
      <Skeleton className="h-9 w-64 max-w-full rounded-lg" />
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-16 w-full rounded-xl" />
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start">
        <div className="bg-card overflow-hidden rounded-2xl border">
          <div className="flex items-center gap-2 border-b px-3 py-2">
            <div className="flex min-w-0 flex-1 gap-1.5 overflow-hidden">
              {Array.from({ length: 4 }, (_, i) => (
                <Skeleton key={i} className="h-8 w-24 shrink-0 rounded-full" />
              ))}
            </div>
            <Skeleton className="hidden h-8 w-40 shrink-0 rounded-lg md:block" />
          </div>
          <div className="bg-muted/40 grid h-[62dvh] grid-cols-3 grid-rows-3 gap-3 p-4 md:h-[min(880px,calc(100dvh-330px))] md:min-h-[460px] md:grid-cols-4">
            <Skeleton className="col-span-1 row-span-3 rounded-lg" />
            <Skeleton className="col-span-2 rounded-lg md:col-span-1" />
            <Skeleton className="col-span-2 rounded-lg md:col-span-2" />
            <Skeleton className="col-span-2 rounded-lg md:col-span-2" />
            <Skeleton className="hidden rounded-lg md:block" />
            <Skeleton className="col-span-2 rounded-lg md:col-span-3" />
          </div>
        </div>
        <div className="flex flex-col gap-4">
          <Skeleton className="h-48 w-full rounded-xl" />
          <Skeleton className="h-32 w-full rounded-xl" />
        </div>
      </div>
    </div>
  );
}
