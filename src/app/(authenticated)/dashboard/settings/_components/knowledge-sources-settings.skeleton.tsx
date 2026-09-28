import { Skeleton } from "~/components/ui/skeleton";

// Mirrors the controls row plus a few source rows while they load.
export function KnowledgeSourcesSettingsSkeleton() {
  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row">
        <Skeleton className="h-9 w-full sm:w-48" />
        <Skeleton className="h-9 flex-1" />
      </div>
      <Skeleton className="h-24 w-full rounded-lg" />
      <ul className="space-y-2">
        {[0, 1, 2].map((i) => (
          <li
            key={i}
            className="border-border flex items-center gap-3 rounded-md border p-3"
          >
            <Skeleton className="size-8 shrink-0 rounded-md" />
            <div className="min-w-0 flex-1 space-y-1.5">
              <Skeleton className="h-4 w-full max-w-xs" />
              <Skeleton className="h-3 w-40" />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
