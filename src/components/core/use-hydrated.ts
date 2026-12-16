"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => undefined;

/**
 * False while React takes over the server's HTML, true from then on (and from
 * the first draw when the page is opened from inside the app). For pages whose
 * data reaches the browser after the server has already sent the loading
 * outline: drawing the outline once more keeps the two the same, so React
 * doesn't throw the page away and start over (error #418).
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}
