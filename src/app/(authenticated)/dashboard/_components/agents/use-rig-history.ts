import { useRef, useState } from "react";
import type { AvatarRig } from "~/lib/live-avatar/rig";
import { replacedBase, replaceFound } from "./avatar-fit";

const KEPT = 50;

export interface Step {
  rig: AvatarRig;
  // The rig as it was found, to tell what the user has done to it since.
  base: AvatarRig;
}

export interface History {
  // The last one is the rig as it is now.
  steps: Step[];
  // From which step on better marks belong in the rig: the one in which the
  // face was last looked for. Infinity once that has been undone.
  from: number;
  // That look changed nothing so far, so better marks are a step of their own.
  fresh: boolean;
}

// Puts better marks in the place of the ones nobody has touched, in every step
// since the last look: undoing something of one's own then doesn't bring the
// worse ones back.
export function improve(history: History, marks: AvatarRig): History {
  const { steps, from, fresh } = history;
  if (from >= steps.length) return history;
  const better = ({ rig, base }: Step): Step => ({
    rig: replaceFound(rig, marks, base),
    base: replacedBase(rig, marks, base),
  });
  const first = fresh ? from + 1 : from;
  return {
    steps: [...steps.slice(0, first), ...steps.slice(from).map(better)],
    from: first,
    fresh: false,
  };
}

// A rig and the ones before it, so any change to its shapes can be undone.
export function useRigHistory(rig: AvatarRig, base = rig) {
  const [history, setHistory] = useState<History>({
    steps: [{ rig, base }],
    from: 0,
    fresh: false,
  });
  // For work that began several changes ago.
  const latest = useRef(history);
  const put = (change: Partial<History>) => {
    latest.current = { ...latest.current, ...change };
    setHistory(latest.current);
  };
  const now = () => latest.current.steps.at(-1)!;
  const replace = (change: Partial<Step>) => [
    ...latest.current.steps.slice(0, -1),
    { ...now(), ...change },
  ];

  return {
    ...history.steps.at(-1)!,
    now,
    canUndo: history.steps.length > 1,
    // Whether the next step back undoes the last look for the face.
    undoesLook: history.steps.length <= history.from + 1,
    // Changes the rig without a step to undo: the rest of a drag, or a name
    // being typed.
    setRig: (next: AvatarRig) => put({ steps: replace({ rig: next }) }),
    // Remembers the rig as it is now, as the step to come back to.
    mark: () => {
      const { steps, from } = latest.current;
      const gone = steps.length > KEPT ? 1 : 0;
      put({
        steps: [...steps.slice(gone), now()],
        from: Math.max(0, from - gone),
      });
    },
    undo: () => {
      const { steps, from } = latest.current;
      if (steps.length < 2) return;
      const left = steps.slice(0, -1);
      put({ steps: left, from: left.length > from ? from : Infinity });
    },
    restart: (next: AvatarRig, base = next) =>
      put({ steps: [{ rig: next, base }], from: 0, fresh: false }),
    // The face was looked for again. `changed` says whether that made a step,
    // and `base` is what to tell the user's own work by from now on.
    settle: (base: AvatarRig, changed: boolean) =>
      put({
        steps: replace({ base }),
        from: latest.current.steps.length - 1,
        fresh: !changed,
      }),
    improve: (marks: AvatarRig) => put(improve(latest.current, marks)),
  };
}
