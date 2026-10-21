import { Skeleton } from "~/components/ui/skeleton";

export function ModelGridSkeleton() {
  return (
    <div className="grid grid-cols-1 gap-3">
      {Array.from({ length: 4 }, (_, i) => (
        <Skeleton key={i} className="h-[66px] w-full rounded-lg" />
      ))}
    </div>
  );
}
