import { Skeleton } from "~/components/ui/skeleton";

export function ModelPickerRowsSkeleton() {
  return (
    <div className="space-y-1 px-2 py-1.5">
      {Array.from({ length: 4 }, (_, i) => (
        <div key={i} className="flex items-center gap-2 py-1">
          <Skeleton className="size-4 shrink-0 rounded" />
          <div className="flex-1 space-y-1">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-3 w-20" />
          </div>
        </div>
      ))}
    </div>
  );
}
