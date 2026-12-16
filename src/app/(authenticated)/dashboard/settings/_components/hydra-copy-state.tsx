import type { RouterOutputs } from "~/clients/trpc";

type Copy = RouterOutputs["trustclaw"]["getHydraKeyStatus"]["copy"];

// Whether it goes on by itself right now, and is worth looking at again.
export function isCopying(copy: Copy): boolean {
  if (!copy || copy.problem) return false;
  return copy.copied + copy.refused < copy.total || copy.toRemove > 0;
}

// How far the copy of somebody's memory in their own HydraDB is.
export function HydraCopyState({ copy }: { copy: Copy }) {
  if (!copy) {
    return (
      <p className="text-destructive text-sm">
        This key can&apos;t be read any more. Replace it to go on.
      </p>
    );
  }
  const { total, copied, refused, toRemove, problem } = copy;
  return (
    <div className="space-y-1 text-sm">
      <p className="font-medium">
        {total === 0
          ? "Nothing to copy yet."
          : copied === total && toRemove === 0
            ? `Up to date: ${copied} copied.`
            : `Copied ${copied} of ${total}.`}
      </p>
      {problem && <p className="text-destructive">{problem}</p>}
      {refused > 0 && (
        <p className="text-muted-foreground">
          {`HydraDB didn't take ${refused} of them. They are still found here.`}
        </p>
      )}
      {toRemove > 0 && (
        <p className="text-muted-foreground">
          Something you deleted is still there.
          {!problem && " It is removed by itself."}
        </p>
      )}
    </div>
  );
}
