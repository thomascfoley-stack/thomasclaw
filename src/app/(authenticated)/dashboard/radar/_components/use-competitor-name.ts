"use client";

import { trpc } from "~/clients/trpc";

// The display name behind a ?competitor=<slug> filter, from the competitor
// table (prefetched by the Radar page). Falls back to the slug while loading.
export function useCompetitorName(slug: string | null): string | null {
  const { data } = trpc.radar.getCompetitors.useQuery(undefined, {
    enabled: slug !== null,
  });
  if (slug === null) return null;
  return data?.competitors.find((c) => c.slug === slug)?.name ?? slug;
}
