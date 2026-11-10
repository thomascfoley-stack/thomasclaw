import { useCallback, useState } from "react";

export function usePendingIds() {
  const [ids, setIds] = useState<ReadonlySet<string>>(new Set());

  const start = useCallback((id: string) => {
    setIds((prev) => new Set(prev).add(id));
  }, []);

  const stop = useCallback((id: string) => {
    setIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }, []);

  return { ids, start, stop };
}
