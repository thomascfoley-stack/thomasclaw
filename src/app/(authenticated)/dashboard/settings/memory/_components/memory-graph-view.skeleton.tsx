import { Skeleton } from "~/components/ui/skeleton";

// Mirrors the graph tab: canvas with its search row and legend, then the
// overview panel (beside it on desktop, below it on a phone).
export function MemoryGraphViewSkeleton() {
  return (
    <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
      <div className="bg-muted/20 relative h-[62dvh] min-h-80 shrink-0 lg:h-auto lg:flex-1">
        <div className="absolute top-3 left-3 flex gap-2">
          <Skeleton className="h-10 w-56 rounded-md sm:h-9 sm:w-72" />
          <Skeleton className="h-10 w-24 rounded-md sm:h-9" />
        </div>
        <Skeleton className="absolute bottom-3 left-3 h-14 w-56 rounded-lg" />
        <Skeleton className="absolute right-3 bottom-3 h-40 w-10 rounded-lg" />
      </div>
      <div className="border-border w-full space-y-6 border-t p-4 lg:w-[400px] lg:border-t-0 lg:border-l lg:p-5">
        <div className="grid grid-cols-3 gap-2">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-16 rounded-lg" />
          ))}
        </div>
        <div className="space-y-2">
          <Skeleton className="h-3 w-28" />
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} className="h-9 w-full rounded-md" />
          ))}
        </div>
      </div>
    </div>
  );
}
