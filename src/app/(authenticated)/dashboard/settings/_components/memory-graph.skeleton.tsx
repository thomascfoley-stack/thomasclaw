import { Skeleton } from "~/components/ui/skeleton";

// Mirrors the graph canvas plus its caption line while HydraDB answers.
export function MemoryGraphSkeleton() {
  return (
    <div className="space-y-2">
      <Skeleton className="h-[220px] w-full rounded-lg sm:h-[300px]" />
      <Skeleton className="h-3 w-48" />
    </div>
  );
}
