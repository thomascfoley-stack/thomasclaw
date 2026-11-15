"use client";

import dayjs from "~/lib/dayjs";
import { trpc } from "~/clients/trpc";
import { Skeleton } from "~/components/ui/skeleton";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "~/components/ui/sheet";
import { ErrorDisplay } from "~/components/core/error-display";
import { SURFACE_LABELS } from "./lab-format";
import { LabResult } from "./lab-result";

// A logged comparison, opened. The log keeps numbers, not passages, so this
// asks HydraDB the question again, both ways, and shows what comes back now.
export function LabDetailSheet({
  id,
  onClose,
}: {
  id: string | null;
  onClose: () => void;
}) {
  const { data, isLoading, error, refetch } = trpc.lab.replay.useQuery(
    { id: id ?? "" },
    { enabled: id !== null, staleTime: 60_000, retry: false },
  );
  const changed =
    data &&
    (data.captured.onlyGraph !== data.metrics.onlyGraph ||
      data.captured.onlyVector !== data.metrics.onlyVector ||
      data.captured.paths !== data.metrics.paths);

  return (
    <Sheet open={id !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side="right"
        className="w-full gap-0 overflow-y-auto p-0 sm:max-w-3xl"
      >
        <SheetHeader className="border-border border-b p-5">
          <SheetTitle className="text-base leading-snug">
            {data?.query ?? "Comparison"}
          </SheetTitle>
          <SheetDescription>
            {data
              ? `${SURFACE_LABELS[data.surface] ?? data.surface} · ${dayjs(data.createdAt).format("MMM D, YYYY h:mm A")} · run again just now`
              : "Asking HydraDB both ways"}
          </SheetDescription>
        </SheetHeader>
        <div className="space-y-5 p-5">
          {error && (
            <ErrorDisplay
              message={error.message || "Failed to run the comparison"}
              retryText="Try again"
              onRetry={() => void refetch()}
            />
          )}
          {!error && (isLoading || !data) && (
            <div className="grid gap-6 md:grid-cols-2">
              {[0, 1].map((col) => (
                <div key={col} className="space-y-3">
                  <Skeleton className="h-4 w-32" />
                  <Skeleton className="h-20 w-full" />
                  <Skeleton className="h-20 w-full" />
                  <Skeleton className="h-20 w-full" />
                </div>
              ))}
            </div>
          )}
          {data && (
            <>
              {changed && (
                <p className="text-muted-foreground border-border rounded-md border px-3 py-2 text-xs">
                  The data has changed since this was logged: then the graph
                  alone found {data.captured.onlyGraph} and vector alone{" "}
                  {data.captured.onlyVector}, over {data.captured.paths}{" "}
                  {data.captured.paths === 1 ? "path" : "paths"}.
                </p>
              )}
              <LabResult graph={data.graph} vector={data.vector} />
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
