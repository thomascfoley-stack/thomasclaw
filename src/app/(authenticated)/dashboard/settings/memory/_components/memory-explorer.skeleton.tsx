import { Skeleton } from "~/components/ui/skeleton";
import { MemoryGraphViewSkeleton } from "./memory-graph-view.skeleton";

// Mirrors the explorer while the route loads: header with tabs, graph tab.
export function MemoryExplorerSkeleton() {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="border-border flex items-center gap-3 border-b px-4 py-3 md:px-6">
        <Skeleton className="size-10 rounded-md sm:size-9" />
        <div className="flex-1 space-y-1.5">
          <Skeleton className="h-5 w-24" />
          <Skeleton className="hidden h-3 w-56 sm:block" />
        </div>
        <Skeleton className="h-9 w-48 rounded-lg" />
      </div>
      <MemoryGraphViewSkeleton />
    </div>
  );
}
