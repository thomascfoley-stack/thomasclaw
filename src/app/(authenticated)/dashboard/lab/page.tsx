import type { Metadata } from "next";
import { trpcServer, HydrateClient } from "~/clients/trpc/server";
import { LabRoom } from "./_components/lab-room";

export const metadata: Metadata = { title: "Lab" };

export default async function LabPage() {
  void trpcServer.api.lab.getSummary.prefetch();
  void trpcServer.api.lab.list.prefetchInfinite({ limit: 30 });

  return (
    <HydrateClient>
      <LabRoom />
    </HydrateClient>
  );
}
