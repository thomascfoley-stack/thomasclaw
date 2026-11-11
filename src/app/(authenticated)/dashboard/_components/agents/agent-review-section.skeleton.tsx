import { Skeleton } from "~/components/ui/skeleton";

export function AgentReviewSectionSkeleton() {
  return (
    <section className="space-y-2">
      <Skeleton className="h-3 w-24" />
      <Skeleton className="h-20 w-full" />
      <div className="grid grid-cols-2 gap-2">
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
      </div>
      <Skeleton className="h-12 w-full" />
    </section>
  );
}
