import { Card, CardContent, CardHeader } from "~/components/ui/card";
import { Skeleton } from "~/components/ui/skeleton";

export function RepsViewSkeleton() {
  return (
    <div className="space-y-4">
      <Skeleton className="h-3 w-72" />
      {Array.from({ length: 3 }, (_, i) => (
        <Card key={i} className="gap-3 py-4">
          <CardHeader className="px-4">
            <Skeleton className="h-5 w-48" />
          </CardHeader>
          <CardContent className="space-y-3 px-4">
            {Array.from({ length: 4 }, (_, j) => (
              <div key={j} className="flex items-center gap-4">
                <Skeleton className="h-4 w-36" />
                <Skeleton className="h-5 w-16 rounded-full" />
                <Skeleton className="hidden h-4 flex-1 md:block" />
                <Skeleton className="h-8 w-8" />
              </div>
            ))}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
