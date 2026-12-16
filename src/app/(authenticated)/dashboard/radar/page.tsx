import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { cache } from "react";
import { trpcServer, HydrateClient } from "~/clients/trpc/server";
import { auth } from "~/server/auth";
import { radarAccessDecision } from "~/server/radar/access";
import { RadarPageClient } from "./_components/radar-page-client";
import { RadarLockedNotice } from "./_components/radar-locked-notice";
import {
  parseRadarParams,
  radarAccountInput,
  radarFeedInput,
  radarQueueInput,
  radarSummaryInput,
  RADAR_REP_EVENTS_INPUT,
  RADAR_REPS_DEFAULT_INPUT,
} from "./_components/radar-format";

// Cached so the page and its title share one session lookup.
const getAccess = cache(async () => {
  const session = await auth.api
    .getSession({ headers: await headers() })
    .catch(() => null);
  return radarAccessDecision(session?.user ?? null);
});

export async function generateMetadata(): Promise<Metadata> {
  const decision = await getAccess();
  const visible = decision.allowed || decision.reason === "auth_lock_off";
  return { title: visible ? "Radar" : "Page not found" };
}

export default async function RadarPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const decision = await getAccess();
  if (!decision.allowed) {
    if (decision.reason === "auth_lock_off") return <RadarLockedNotice />;
    notFound();
  }

  const sp = await searchParams;
  const params = parseRadarParams((k) => {
    const v = sp[k];
    return Array.isArray(v) ? v[0] : v;
  });

  // Awaited like the settings page: settled-before-render avoids hydration
  // mismatches from prefetches that resolve mid-stream.
  const prefetches: Array<Promise<void>> = [
    trpcServer.api.radar.getSummary.prefetch(radarSummaryInput(params)),
    trpcServer.api.radar.getCompetitors.prefetch(),
    trpcServer.api.radar.getCategories.prefetch(),
  ];
  if (params.view === "queue") {
    prefetches.push(
      trpcServer.api.radar.getQueue.prefetch(radarQueueInput(params)),
    );
  } else if (params.view === "activity") {
    prefetches.push(
      trpcServer.api.radar.getFeed.prefetchInfinite(radarFeedInput(params)),
    );
  } else if (params.view === "reps") {
    prefetches.push(
      trpcServer.api.radar.getReps.prefetch(RADAR_REPS_DEFAULT_INPUT),
      trpcServer.api.radar.getRepEvents.prefetchInfinite(
        RADAR_REP_EVENTS_INPUT,
      ),
    );
  } else {
    prefetches.push(trpcServer.api.radar.getSettings.prefetch());
  }
  if (params.companyId) {
    // A NOT_FOUND here must not break the page: the sheet shows it.
    prefetches.push(
      trpcServer.api.radar.getAccount
        .prefetch(radarAccountInput(params, params.companyId))
        .catch(() => undefined),
    );
  }
  await Promise.all(prefetches);

  return (
    <HydrateClient>
      <RadarPageClient />
    </HydrateClient>
  );
}
