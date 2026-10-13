import { Skeleton } from "~/components/ui/skeleton";
import { RadarHeaderSkeleton } from "./radar-header.skeleton";
import { KpiTilesSkeleton } from "./kpi-tiles.skeleton";
import { CompetitorActivityCardSkeleton } from "./competitor-activity-card.skeleton";
import { AccountsSectionSkeleton } from "./accounts-section.skeleton";

export function RadarPageSkeleton() {
  return (
    <div className="mx-auto w-full max-w-6xl space-y-4 p-4 md:space-y-6 md:p-6">
      <RadarHeaderSkeleton />
      <Skeleton className="h-9 w-full sm:w-64" />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Skeleton className="h-9 w-full sm:w-80" />
        <Skeleton className="h-6 w-32" />
      </div>
      <KpiTilesSkeleton />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <CompetitorActivityCardSkeleton />
        </div>
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
      <AccountsSectionSkeleton />
    </div>
  );
}
