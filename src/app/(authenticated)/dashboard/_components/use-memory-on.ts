"use client";

import { trpc } from "~/clients/trpc";

// Whether memory and knowledge work on this site. False until that is known,
// so what depends on them never shows up only to vanish. The navigation
// already loads this status on every page.
export function useMemoryOn(): boolean {
  const { data } = trpc.trustclaw.getStatus.useQuery();
  return data?.memoryConfigured ?? false;
}
