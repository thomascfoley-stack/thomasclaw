"use client";

import { trpc } from "~/clients/trpc";
import { useHydrated } from "~/components/core/use-hydrated";

// Whether the site has a HydraDB of its own, which the Lab, connected sources
// and the graphs of shared spaces need. False until that is known, so what
// depends on it never shows up only to vanish. The navigation already loads
// this status on every page, so a page can have it before it has taken over
// the server's HTML, which was drawn without it.
export function useHydraOn(): boolean {
  const { data } = trpc.trustclaw.getStatus.useQuery();
  const hydrated = useHydrated();
  return hydrated && (data?.hydraConfigured ?? false);
}
