import type { Metadata } from "next";
import { trpcServer, HydrateClient } from "~/clients/trpc/server";
import { ErrorBoundary } from "~/components/core/error-boundary";
import { JoinSpace } from "./_components/join-space";

export const metadata: Metadata = { title: "Join a space" };

// The join screen behind an invite link: who's in the space, what's seated,
// where the memory lives, and Join.
export default async function JoinSpacePage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  void trpcServer.api.office.spaces.previewInvite.prefetch({ code });
  return (
    <HydrateClient>
      <ErrorBoundary>
        <JoinSpace code={code} />
      </ErrorBoundary>
    </HydrateClient>
  );
}
