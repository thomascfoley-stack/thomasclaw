import { Skeleton } from "~/components/ui/skeleton";

export function OfficeFloorSkeleton() {
  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-3 p-3 md:p-4">
      <Skeleton className="h-36 w-full rounded-xl lg:h-24" />
      <div className="flex gap-1.5 overflow-hidden">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-8 w-24 shrink-0 rounded-full" />
        ))}
      </div>
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-56 w-full rounded-xl" />
          ))}
        </div>
        <div className="flex flex-col gap-3">
          <Skeleton className="h-48 w-full rounded-xl" />
          <Skeleton className="h-32 w-full rounded-xl" />
        </div>
      </div>
    </div>
  );
}
