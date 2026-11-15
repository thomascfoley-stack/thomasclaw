import { Skeleton } from "~/components/ui/skeleton";

export function LabSummarySkeleton() {
  return (
    <div className="space-y-6">
      <Skeleton className="h-2 w-full rounded-full" />
      <div className="grid grid-cols-2 gap-6 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="space-y-2">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-6 w-16" />
          </div>
        ))}
      </div>
    </div>
  );
}
