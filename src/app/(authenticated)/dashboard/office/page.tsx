import type { Metadata } from "next";
import { trpcServer, HydrateClient } from "~/clients/trpc/server";
import { ErrorBoundary } from "~/components/core/error-boundary";
import { OfficeFloor } from "./_components/office-floor";

export const metadata: Metadata = { title: "Bot Office" };

export default async function OfficePage() {
  await Promise.all([
    trpcServer.api.office.getOffice.prefetch(),
    trpcServer.api.office.getFeed.prefetch(),
  ]);
  return (
    <HydrateClient>
      <ErrorBoundary>
        <OfficeFloor />
      </ErrorBoundary>
    </HydrateClient>
  );
}
