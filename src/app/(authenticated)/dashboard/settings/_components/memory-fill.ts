import type { RouterOutputs } from "~/clients/trpc";

type Usage = NonNullable<RouterOutputs["trustclaw"]["getMemoryUsage"]>;

const ALMOST_FULL = 0.8;

// How full memory is, 0 to 1. It is limited in size and in items, and whichever
// runs out first stops new saves.
export function memoryFill(usage: Usage): {
  share: number;
  warning: string | null;
} {
  const share = Math.min(
    1,
    Math.max(usage.bytes / usage.limitBytes, usage.items / usage.limitItems),
  );
  return {
    share,
    warning:
      share < ALMOST_FULL
        ? null
        : `Memory is ${share < 1 ? "almost " : ""}full. Delete files or memories you no longer need to make room for new ones.`,
  };
}
