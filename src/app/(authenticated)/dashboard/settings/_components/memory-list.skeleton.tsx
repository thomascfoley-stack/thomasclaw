import { Skeleton } from "~/components/ui/skeleton";

// Mirrors the memory list: its search row, the count line and a few cards.
export function MemoryListSkeleton() {
  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row">
        <Skeleton className="h-9 flex-1 rounded-md" />
        <Skeleton className="h-9 w-full rounded-md sm:w-44" />
      </div>
      <Skeleton className="h-3 w-40" />
      <ul className="space-y-2">
        {[0, 1, 2].map((i) => (
          <li
            key={i}
            className="border-border space-y-2 rounded-lg border p-3 sm:p-4"
          >
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-3/4" />
            <div className="flex items-center gap-2 pt-1">
              <Skeleton className="h-5 w-16 rounded-full" />
              <Skeleton className="h-3 w-20" />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
