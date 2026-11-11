import { Skeleton } from "~/components/ui/skeleton";
import { LaneCardSkeleton } from "./lane-card.skeleton";

export function SdrPageSkeleton() {
  return (
    <div className="mx-auto w-full max-w-6xl space-y-4 p-4 md:space-y-6 md:p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-2">
          <Skeleton className="h-7 w-40" />
          <Skeleton className="h-4 w-72 max-w-full" />
        </div>
        <Skeleton className="h-10 w-44" />
      </div>
      <Skeleton className="h-9 w-full sm:w-80" />
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {Array.from({ length: 4 }, (_, i) => (
          <LaneCardSkeleton key={i} />
        ))}
      </div>
    </div>
  );
}
