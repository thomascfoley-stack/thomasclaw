"use client";

import { useEffect, useState } from "react";
import { trpc } from "~/clients/trpc";
import { ErrorDisplay } from "~/components/core/error-display";
import { OfficeFloorSkeleton } from "./office-floor.skeleton";
import { OfficeScene } from "./office-scene";
import { REFRESH_MS } from "./office-model";

export function OfficeFloor() {
  const { data, isLoading, error, refetch } = trpc.office.getOffice.useQuery(
    undefined,
    { refetchInterval: REFRESH_MS, refetchOnWindowFocus: "always" },
  );
  // Times render in the viewer's own timezone, which the server can't know:
  // the prefetched data paints on the first client render instead of in SSR.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  if (!mounted || isLoading) return <OfficeFloorSkeleton />;
  if (error || !data) {
    return (
      <ErrorDisplay
        message={error?.message ?? "Couldn't load the office."}
        retryText="Try again"
        onRetry={() => void refetch()}
      />
    );
  }
  return <OfficeScene data={data} />;
}
