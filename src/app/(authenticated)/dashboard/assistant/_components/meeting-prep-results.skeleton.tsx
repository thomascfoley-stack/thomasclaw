import { Skeleton } from "~/components/ui/skeleton";

export function MeetingPrepResultsSkeleton() {
  return (
    <div role="status" aria-live="polite" className="space-y-3">
      <p className="text-muted-foreground text-sm">
        Reading today’s meetings and related mail, then asking your model…
      </p>
      <div aria-hidden="true" className="space-y-3">
        <Skeleton className="h-28 rounded-lg" />
        <Skeleton className="h-28 rounded-lg" />
      </div>
    </div>
  );
}
