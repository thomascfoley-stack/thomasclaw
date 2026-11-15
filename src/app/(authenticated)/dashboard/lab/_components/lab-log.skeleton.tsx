import { Skeleton } from "~/components/ui/skeleton";

export function LabLogSkeleton() {
  return (
    <ul className="space-y-1">
      {[0, 1, 2, 3, 4].map((i) => (
        <li key={i} className="flex items-center gap-6 px-3 py-3">
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-3 w-32" />
          </div>
          <Skeleton className="h-1.5 w-24 rounded-full" />
        </li>
      ))}
    </ul>
  );
}
