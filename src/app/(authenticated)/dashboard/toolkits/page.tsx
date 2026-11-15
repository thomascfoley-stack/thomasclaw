import type { Metadata } from "next";
import { trpcServer, HydrateClient } from "~/clients/trpc/server";
import { ToolkitsClient } from "./_components/toolkits-client";

export const metadata: Metadata = { title: "Toolkits" };

export default async function Page() {
  void trpcServer.api.toolkits.getToolkits.prefetchInfinite({
    limit: 20,
  });

  return (
    <HydrateClient>
      <ToolkitsClient />
    </HydrateClient>
  );
}
