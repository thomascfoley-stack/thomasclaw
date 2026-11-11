import { Skeleton } from "~/components/ui/skeleton";

export function CampaignsListSkeleton() {
  return (
    <div className="divide-y rounded-lg border">
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="space-y-2">
            <Skeleton className="h-4 w-56" />
            <Skeleton className="h-3 w-72" />
          </div>
          <Skeleton className="h-9 w-40" />
        </div>
      ))}
    </div>
  );
}
