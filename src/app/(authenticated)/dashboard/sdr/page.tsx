import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { trpcServer, HydrateClient } from "~/clients/trpc/server";
import { auth } from "~/server/auth";
import { sdrAccessDecision } from "~/server/sdr/access";
import { SdrPageClient } from "./_components/sdr-page-client";
import { SdrLockedNotice } from "./_components/sdr-locked-notice";
import { SDR_LEDGER_INPUT, SDR_RUNS_INPUT } from "./_components/sdr-format";

export const metadata: Metadata = { title: "SDR" };

// The HydraDB SDR command center (docs/sdr.md): lanes, caps, run reports,
// the ledger and settings. Hidden unless SDR_ENABLED and the SDR allow-list
// admit the viewer.
export default async function SdrPage() {
  const session = await auth.api
    .getSession({ headers: await headers() })
    .catch(() => null);
  const decision = sdrAccessDecision(session?.user ?? null);
  if (!decision.allowed) {
    if (decision.reason === "auth_lock_off") return <SdrLockedNotice />;
    notFound();
  }

  await Promise.all([
    trpcServer.api.sdr.getOverview.prefetch(),
    trpcServer.api.sdr.getRuns.prefetchInfinite(SDR_RUNS_INPUT),
    trpcServer.api.sdr.getLedger.prefetchInfinite(SDR_LEDGER_INPUT),
  ]);

  return (
    <HydrateClient>
      <SdrPageClient />
    </HydrateClient>
  );
}
