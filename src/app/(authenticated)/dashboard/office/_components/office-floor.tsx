"use client";

import { useEffect, useState } from "react";
import { trpc } from "~/clients/trpc";
import { ErrorDisplay } from "~/components/core/error-display";
import { OfficeFloorSkeleton } from "./office-floor.skeleton";
import { OfficeScene } from "./office-scene";
import { REFRESH_MS } from "./office-model";
import { SpaceScene } from "./space-scene";

// The building to show: the user's own office, or a space they're in.
export function OfficeFloor({ spaceId }: { spaceId: string | null }) {
  const office = trpc.office.getOffice.useQuery(undefined, {
    enabled: spaceId === null,
    refetchInterval: REFRESH_MS,
    refetchOnWindowFocus: "always",
  });
  const space = trpc.office.spaces.getOffice.useQuery(
    { spaceId: spaceId ?? "" },
    {
      enabled: spaceId !== null,
      refetchInterval: REFRESH_MS,
      refetchOnWindowFocus: "always",
    },
  );
  // Times render in the viewer's own timezone, which the server can't know:
  // the prefetched data paints on the first client render instead of in SSR.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const active = spaceId === null ? office : space;
  if (!mounted || active.isLoading) return <OfficeFloorSkeleton />;
  if (active.error || !active.data) {
    return (
      <ErrorDisplay
        message={active.error?.message ?? "Couldn't load the office."}
        retryText="Try again"
        onRetry={() => void active.refetch()}
      />
    );
  }
  if (spaceId !== null && space.data) {
    return <SpaceScene data={space.data} />;
  }
  if (office.data) return <OfficeScene data={office.data} />;
  return <OfficeFloorSkeleton />;
}
