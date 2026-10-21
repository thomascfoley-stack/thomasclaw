import { Skeleton } from "~/components/ui/skeleton";

export function AccountSheetSkeleton() {
  return (
    <div className="space-y-6 px-4 pb-4">
      <div className="space-y-2">
        <Skeleton className="h-6 w-48" />
        <div className="flex gap-2">
          <Skeleton className="h-5 w-16 rounded-full" />
          <Skeleton className="h-5 w-24 rounded-full" />
          <Skeleton className="h-5 w-12 rounded-full" />
        </div>
        <Skeleton className="h-3 w-40" />
      </div>
      <div className="space-y-2">
        <Skeleton className="h-4 w-12" />
        <div className="flex flex-wrap gap-1.5">
          <Skeleton className="h-5 w-40 rounded-full" />
          <Skeleton className="h-5 w-28 rounded-full" />
          <Skeleton className="h-5 w-32 rounded-full" />
        </div>
        <Skeleton className="h-3 w-full" />
      </div>
      <div className="space-y-3">
        <Skeleton className="h-4 w-40" />
        {Array.from({ length: 3 }, (_, i) => (
          <div key={i} className="space-y-1.5">
            <Skeleton className="h-4 w-44" />
            <Skeleton className="h-3 w-32" />
          </div>
        ))}
      </div>
      <div className="space-y-3">
        <Skeleton className="h-4 w-28" />
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-10 w-full" />
        ))}
      </div>
    </div>
  );
}
