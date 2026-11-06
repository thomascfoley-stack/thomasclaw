import { Skeleton } from "~/components/ui/skeleton";

// Mirrors the "Mentioned in" list while HydraDB searches.
export function MemoryEntityMentionsSkeleton() {
  return (
    <ul className="space-y-2">
      {[0, 1, 2].map((i) => (
        <li key={i} className="border-border space-y-2 rounded-lg border p-3">
          <div className="flex items-center gap-2">
            <Skeleton className="size-4 rounded" />
            <Skeleton className="h-4 w-40" />
          </div>
          <Skeleton className="h-3 w-full" />
          <Skeleton className="h-3 w-2/3" />
        </li>
      ))}
    </ul>
  );
}
