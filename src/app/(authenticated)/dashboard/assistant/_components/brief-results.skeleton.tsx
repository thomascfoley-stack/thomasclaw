import { Skeleton } from "~/components/ui/skeleton";

export function BriefResultsSkeleton() {
  return (
    <div role="status" aria-live="polite" className="space-y-4">
      <p className="text-muted-foreground text-sm">
        Reviewing sources for a new brief…
      </p>
      <div aria-hidden="true" className="grid gap-4 lg:grid-cols-2">
        <Skeleton className="h-64 rounded-xl" />
        <Skeleton className="h-64 rounded-xl" />
      </div>
    </div>
  );
}
