import { Skeleton } from "~/components/ui/skeleton";

export function AgentProfileSectionSkeleton() {
  return (
    <div className="border-border flex items-start gap-3 rounded-xl border p-3">
      <Skeleton className="mt-0.5 size-4 shrink-0 rounded" />
      <div className="flex-1 space-y-2">
        <Skeleton className="h-4 w-16" />
        <Skeleton className="h-3 w-full" />
        <Skeleton className="h-3 w-4/5" />
      </div>
    </div>
  );
}
