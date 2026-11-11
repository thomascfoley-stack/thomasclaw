import { Skeleton } from "~/components/ui/skeleton";

// The page's shape while it loads: the map filling the frame with its
// header in the corner, and the side panel.
export function OfficeFloorSkeleton() {
  return (
    <div className="flex flex-col lg:h-full lg:min-h-[540px] lg:flex-row">
      <div className="relative flex min-w-0 flex-col lg:flex-1">
        <div className="z-10 flex flex-col gap-2 p-3 lg:absolute lg:top-0 lg:left-0">
          <Skeleton className="h-9 w-56 max-w-full rounded-full" />
          <Skeleton className="h-12 w-[28rem] max-w-full rounded-xl" />
        </div>
        <div className="bg-muted/40 h-[68dvh] min-h-[380px] lg:h-full lg:min-h-0" />
      </div>
      <div className="flex flex-col gap-3 p-3 lg:w-[360px] lg:shrink-0 lg:border-l">
        <Skeleton className="h-48 w-full rounded-xl" />
        <Skeleton className="h-32 w-full rounded-xl" />
        <Skeleton className="h-32 w-full rounded-xl" />
      </div>
    </div>
  );
}
