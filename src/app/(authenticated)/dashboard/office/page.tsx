import type { Metadata } from "next";
import { trpcServer, HydrateClient } from "~/clients/trpc/server";
import { ErrorBoundary } from "~/components/core/error-boundary";
import { OfficeFloor } from "./_components/office-floor";

export const metadata: Metadata = { title: "Bot Office" };

// ?space=<id> opens one of the user's spaces instead of their own office.
export default async function OfficePage({
  searchParams,
}: {
  searchParams: Promise<{ space?: string | string[] }>;
}) {
  const params = await searchParams;
  const spaceId =
    typeof params.space === "string" && params.space ? params.space : null;
  await Promise.all([
    trpcServer.api.office.spaces.list.prefetch(),
    spaceId
      ? trpcServer.api.office.spaces.getOffice.prefetch({ spaceId })
      : trpcServer.api.office.getOffice.prefetch(),
    spaceId ? Promise.resolve() : trpcServer.api.office.getFeed.prefetch(),
  ]);
  return (
    <HydrateClient>
      <ErrorBoundary>
        <OfficeFloor spaceId={spaceId} />
      </ErrorBoundary>
    </HydrateClient>
  );
}
