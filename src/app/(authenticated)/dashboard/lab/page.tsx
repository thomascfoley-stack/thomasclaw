import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { trpcServer, HydrateClient } from "~/clients/trpc/server";
import { isHydraConfigured } from "~/server/clients/hydradb";
import { LabRoom } from "./_components/lab-room";

export const metadata: Metadata = { title: "Lab" };

// It compares two ways of searching HydraDB, so without one there is no Lab.
export default async function LabPage() {
  if (!isHydraConfigured()) notFound();
  void trpcServer.api.lab.getSummary.prefetch();
  void trpcServer.api.lab.list.prefetchInfinite({ limit: 30 });

  return (
    <HydrateClient>
      <LabRoom />
    </HydrateClient>
  );
}
