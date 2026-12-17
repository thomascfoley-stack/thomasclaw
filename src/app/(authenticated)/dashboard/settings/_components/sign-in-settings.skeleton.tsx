import { Skeleton } from "~/components/ui/skeleton";

// Mirrors the password row and one row to connect.
export function SignInSettingsSkeleton() {
  return (
    <div className="space-y-4">
      <Skeleton className="h-10 w-full rounded-md" />
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <Skeleton className="h-4 w-64 max-w-full" />
        <Skeleton className="h-11 w-full sm:h-9 sm:w-32" />
      </div>
    </div>
  );
}
