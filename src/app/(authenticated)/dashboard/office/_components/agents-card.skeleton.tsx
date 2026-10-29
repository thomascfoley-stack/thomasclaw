import { Card, CardContent, CardHeader } from "~/components/ui/card";
import { Skeleton } from "~/components/ui/skeleton";

export function AgentsCardSkeleton() {
  return (
    <Card className="gap-3 py-4">
      <CardHeader className="px-4">
        <Skeleton className="h-4 w-32" />
      </CardHeader>
      <CardContent className="flex flex-col gap-2 px-4">
        <Skeleton className="h-3 w-full" />
        <Skeleton className="h-3 w-2/3" />
        <Skeleton className="h-8 w-36" />
      </CardContent>
    </Card>
  );
}
