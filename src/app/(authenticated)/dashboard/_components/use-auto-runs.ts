"use client";

import { z } from "zod";
import { trpc, type RouterOutputs } from "~/clients/trpc";

type AutoRuns = RouterOutputs["trustclaw"]["getAutoRuns"];

const dismissedKey = (userId: string) =>
  `trustclaw-auto-runs-dismissed:${userId}`;

// What the person dismissed in this browser: names, and ids of tasks.
function dismissedBy(userId: string): string[] {
  try {
    const stored = localStorage.getItem(dismissedKey(userId)) ?? "[]";
    return z.array(z.string()).parse(JSON.parse(stored));
  } catch {
    return [];
  }
}

const without = (runs: AutoRuns, dismissed: string[]): AutoRuns => ({
  names: runs.names.filter((name) => !dismissed.includes(name)),
  yearly: runs.yearly.filter(({ id }) => !dismissed.includes(id)),
});

// What an older account does by itself, without what the person dismissed the
// notice about. Something new shows it again.
export function useAutoRuns(userId: string | undefined): AutoRuns & {
  dismiss: (seen: string[]) => void;
} {
  const utils = trpc.useUtils();
  const { data } = trpc.trustclaw.getAutoRuns.useQuery(undefined, {
    enabled: !!userId,
    refetchOnWindowFocus: "always",
  });

  return {
    ...(userId && data
      ? without(data, dismissedBy(userId))
      : { names: [], yearly: [] }),
    dismiss: (seen) => {
      if (!userId) return;
      try {
        localStorage.setItem(
          dismissedKey(userId),
          JSON.stringify([...new Set([...dismissedBy(userId), ...seen])]),
        );
      } catch {
        // It can't be remembered: gone until the list is next read.
      }
      utils.trustclaw.getAutoRuns.setData(
        undefined,
        (runs) => runs && without(runs, seen),
      );
    },
  };
}
