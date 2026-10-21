import { Card, CardContent } from "~/components/ui/card";
import { Skeleton } from "~/components/ui/skeleton";

export function QueueListSkeleton() {
  return (
    <Card className="gap-0 py-0">
      <CardContent className="px-0">
        <ul className="divide-border divide-y">
          {Array.from({ length: 6 }, (_, i) => (
            <li key={i} className="space-y-2 px-4 py-3">
              <div className="flex items-center gap-2">
                <Skeleton className="h-4 w-4" />
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-5 w-14 rounded-full" />
                <Skeleton className="ml-auto hidden h-3 w-48 md:block" />
              </div>
              <div className="flex gap-1.5">
                <Skeleton className="h-5 w-40 rounded-full" />
                <Skeleton className="h-5 w-28 rounded-full" />
                <Skeleton className="hidden h-5 w-24 rounded-full md:block" />
              </div>
              <Skeleton className="hidden h-3 w-3/4 md:block" />
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
