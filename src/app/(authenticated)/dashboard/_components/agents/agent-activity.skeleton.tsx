import { Skeleton } from "~/components/ui/skeleton";

export function AgentActivitySkeleton() {
  return (
    <ul className="divide-border divide-y">
      {[0, 1, 2].map((row) => (
        <li key={row} className="flex gap-2.5 py-2.5">
          <Skeleton className="mt-0.5 size-4 shrink-0 rounded-full" />
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-3 w-14" />
            </div>
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-24" />
          </div>
        </li>
      ))}
    </ul>
  );
}
