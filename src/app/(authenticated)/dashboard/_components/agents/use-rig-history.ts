import { useState } from "react";
import type { AvatarRig } from "~/lib/live-avatar/rig";

const KEPT = 50;

// A rig and the ones before it, so any change to its shapes can be undone.
export function useRigHistory(start: AvatarRig) {
  const [rig, setRig] = useState(start);
  const [past, setPast] = useState<AvatarRig[]>([]);
  return {
    rig,
    // Changes the rig without a step to undo: the rest of a drag, or a name
    // being typed.
    setRig,
    // Remembers the rig as it is now, as the step to come back to.
    mark: () => setPast((steps) => [...steps.slice(1 - KEPT), rig]),
    undo: () => {
      const last = past.at(-1);
      if (!last) return;
      setRig(last);
      setPast((steps) => steps.slice(0, -1));
    },
    canUndo: past.length > 0,
    restart: (next: AvatarRig) => {
      setRig(next);
      setPast([]);
    },
  };
}
