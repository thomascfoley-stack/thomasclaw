import { Skeleton } from "~/components/ui/skeleton";

export function SendDraftPanelSkeleton() {
  return (
    <div className="space-y-3" aria-hidden="true">
      <div className="space-y-2">
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="h-4 w-3/4" />
      </div>
      <Skeleton className="h-32 w-full" />
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Skeleton className="h-11 w-full sm:h-9 sm:w-20" />
        <Skeleton className="h-11 w-full sm:h-9 sm:w-20" />
      </div>
    </div>
  );
}
