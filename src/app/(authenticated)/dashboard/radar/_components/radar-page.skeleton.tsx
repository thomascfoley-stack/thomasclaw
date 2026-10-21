import { Skeleton } from "~/components/ui/skeleton";
import { RadarHeaderSkeleton } from "./radar-header.skeleton";
import { BriefStripSkeleton } from "./brief-strip.skeleton";
import { CompetitorPressureSkeleton } from "./competitor-pressure.skeleton";
import { QueueListSkeleton } from "./queue-list.skeleton";

export function RadarPageSkeleton() {
  return (
    <div className="mx-auto w-full max-w-6xl space-y-4 p-4 md:space-y-6 md:p-6">
      <RadarHeaderSkeleton />
      <Skeleton className="h-9 w-full sm:w-80" />
      <BriefStripSkeleton />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <Skeleton className="h-9 w-full sm:w-44" />
        <Skeleton className="h-6 w-32" />
        <Skeleton className="h-6 w-56" />
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_18rem] lg:gap-6">
        <QueueListSkeleton />
        <CompetitorPressureSkeleton />
      </div>
    </div>
  );
}
