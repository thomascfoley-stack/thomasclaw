import { Card, CardContent } from "~/components/ui/card";
import { Skeleton } from "~/components/ui/skeleton";

export function BriefStripSkeleton() {
  return (
    <Card className="gap-0 py-4 md:py-5">
      <CardContent className="flex flex-col gap-4 px-4 md:flex-row md:items-start md:gap-6 md:px-6">
        <div className="flex shrink-0 items-baseline gap-3 md:flex-col md:items-start md:gap-2">
          <Skeleton className="h-12 w-12 md:h-14 md:w-14" />
          <Skeleton className="h-4 w-16" />
        </div>
        <div className="min-w-0 flex-1 space-y-2">
          <Skeleton className="h-5 w-full md:w-3/4" />
          <Skeleton className="h-5 w-2/3 md:w-1/2" />
          <Skeleton className="h-3 w-full md:w-2/3" />
        </div>
      </CardContent>
    </Card>
  );
}
