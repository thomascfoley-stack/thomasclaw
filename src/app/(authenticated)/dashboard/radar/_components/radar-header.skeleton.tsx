import { Skeleton } from "~/components/ui/skeleton";

export function RadarHeaderSkeleton() {
  return (
    <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
      <div className="space-y-2">
        <Skeleton className="h-8 w-64 md:h-9" />
        <Skeleton className="h-4 w-full max-w-lg" />
        <Skeleton className="h-3 w-56" />
      </div>
      <div className="flex gap-2">
        <Skeleton className="h-9 w-28" />
        <Skeleton className="h-9 w-32" />
      </div>
    </div>
  );
}
