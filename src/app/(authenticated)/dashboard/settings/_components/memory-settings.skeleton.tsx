import { Skeleton } from "~/components/ui/skeleton";
import { MemoryListSkeleton } from "./memory-list.skeleton";

// Mirrors the Memory card: the explorer link, then the memory list.
export function MemorySettingsSkeleton() {
  return (
    <div className="space-y-6">
      <div className="border-border flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-center">
        <Skeleton className="size-10 shrink-0 rounded-lg" />
        <div className="flex-1 space-y-1.5">
          <Skeleton className="h-4 w-48" />
          <Skeleton className="h-3 w-full max-w-sm" />
        </div>
        <Skeleton className="h-9 w-full rounded-md sm:w-32" />
      </div>
      <MemoryListSkeleton />
    </div>
  );
}
