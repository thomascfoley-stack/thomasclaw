import { useEffect, useRef } from "react";

// Calls onEnd when a job's last run moves on: a run has just finished on the
// server. Pass undefined until the job is loaded.
export function useRunEnd(
  lastRunAt: Date | null | undefined,
  onEnd: () => void,
) {
  const seen = useRef<number | null>(null);
  const current = lastRunAt === undefined ? null : (lastRunAt?.getTime() ?? 0);
  useEffect(() => {
    if (current !== null && seen.current !== null && seen.current !== current) {
      onEnd();
    }
    seen.current = current;
  }, [current, onEnd]);
}
