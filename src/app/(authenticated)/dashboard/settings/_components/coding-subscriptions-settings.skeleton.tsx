import { Skeleton } from "~/components/ui/skeleton";

export function CodingSubscriptionsSettingsSkeleton() {
  return (
    <div className="space-y-3">
      {[0, 1].map((row) => (
        <div
          key={row}
          className="border-border flex items-center justify-between gap-3 rounded-md border px-3 py-2"
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-4 w-40" />
          </div>
          <Skeleton className="h-8 w-20 shrink-0 rounded-md" />
        </div>
      ))}
    </div>
  );
}
