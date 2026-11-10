"use client";

import { useEffect, useState } from "react";

// True below Tailwind's `lg` breakpoint, where the office's side column
// drops under the map and a bot's detail opens in a bottom sheet instead.
const QUERY = "(max-width: 1023px)";

export function useBelowLg(): boolean {
  const [below, setBelow] = useState(false);

  useEffect(() => {
    const mql = window.matchMedia(QUERY);
    const update = () => setBelow(mql.matches);
    update();
    mql.addEventListener("change", update);
    return () => mql.removeEventListener("change", update);
  }, []);

  return below;
}
