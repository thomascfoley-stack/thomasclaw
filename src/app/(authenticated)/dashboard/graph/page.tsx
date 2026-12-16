import type { Metadata } from "next";
import { trpcServer, HydrateClient } from "~/clients/trpc/server";
import { MemoryExplorer } from "./_components/memory-explorer";

export const metadata: Metadata = { title: "Context graph" };

export default async function MemoryPage() {
  // The graph itself is not prefetched: it's the heaviest read and
  // the page shows its skeleton while it lands.
  void trpcServer.api.office.spaces.list.prefetch();
  await Promise.all([
    trpcServer.api.trustclaw.getHydraKeyStatus.prefetch(),
    trpcServer.api.trustclaw.getBuckets.prefetch(),
    trpcServer.api.trustclaw.getMemories.prefetchInfinite({ limit: 50 }),
  ]);

  return (
    <HydrateClient>
      <MemoryExplorer />
    </HydrateClient>
  );
}
