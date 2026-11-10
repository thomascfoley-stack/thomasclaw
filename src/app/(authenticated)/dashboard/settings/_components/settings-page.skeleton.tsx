import { Skeleton } from "~/components/ui/skeleton";
import { Card, CardContent, CardHeader } from "~/components/ui/card";

const OVERVIEW_ITEMS = 7;
const NAV_ITEMS = 5;
const CARDS = 3;

export function SettingsPageSkeleton() {
  return (
    <div className="mx-auto w-full max-w-5xl space-y-6 p-4 md:p-8">
      <div className="space-y-2">
        <Skeleton className="h-8 w-32" />
        <Skeleton className="h-4 w-64 max-w-full" />
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
        {Array.from({ length: OVERVIEW_ITEMS }, (_, i) => (
          <Skeleton key={i} className="h-12 w-full" />
        ))}
      </div>
      <div className="flex flex-col gap-4 md:flex-row md:gap-8">
        <div className="flex gap-1 overflow-hidden md:w-56 md:shrink-0 md:flex-col">
          {Array.from({ length: NAV_ITEMS }, (_, i) => (
            <Skeleton
              key={i}
              className="h-11 w-24 shrink-0 md:h-10 md:w-full"
            />
          ))}
        </div>
        <div className="min-w-0 flex-1 space-y-6 md:max-w-2xl">
          <div className="space-y-2">
            <Skeleton className="h-6 w-40" />
            <Skeleton className="h-4 w-72 max-w-full" />
          </div>
          {Array.from({ length: CARDS }, (_, i) => (
            <Card key={i}>
              <CardHeader>
                <Skeleton className="h-5 w-32" />
                <Skeleton className="h-4 w-64 max-w-full" />
              </CardHeader>
              <CardContent className="space-y-3">
                <Skeleton className="h-10 w-full sm:w-72" />
                <Skeleton className="h-9 w-20" />
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    </div>
  );
}
