import { Skeleton } from "~/components/ui/skeleton";

export function SignalFeedSkeleton() {
  return (
    <ul className="divide-border divide-y border-t">
      {Array.from({ length: 6 }, (_, i) => (
        <li key={i} className="space-y-2 px-4 py-3">
          <div className="flex items-center gap-2">
            <Skeleton className="h-3 w-16" />
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-4 w-12 rounded-full" />
          </div>
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-3 w-full max-w-md" />
        </li>
      ))}
    </ul>
  );
}
