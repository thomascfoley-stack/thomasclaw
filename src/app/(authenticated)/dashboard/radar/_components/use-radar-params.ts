"use client";

import { useCallback, useMemo, useOptimistic, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  parseRadarParams,
  radarParamsToQuery,
  type RadarParams,
} from "./radar-format";

export function useRadarParams(): {
  params: RadarParams;
  update: (patch: Partial<RadarParams>) => void;
  isPending: boolean;
} {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const [isPending, startTransition] = useTransition();

  const committed = useMemo(
    () => parseRadarParams((k) => searchParams.get(k)),
    [searchParams],
  );
  const [params, setOptimisticParams] = useOptimistic(committed);

  const update = useCallback(
    (patch: Partial<RadarParams>) => {
      const next: RadarParams = { ...params, ...patch };
      const query = radarParamsToQuery(next);
      startTransition(() => {
        setOptimisticParams(next);
        router.replace(query ? `${pathname}?${query}` : pathname, {
          scroll: false,
        });
      });
    },
    [params, pathname, router, setOptimisticParams],
  );

  return { params, update, isPending };
}
