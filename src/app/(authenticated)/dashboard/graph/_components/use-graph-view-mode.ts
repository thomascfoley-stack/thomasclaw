"use client";

import { useCallback, useState } from "react";
import type { GraphViewMode } from "./graph-view-mode";

const STORAGE_KEY = "trustclaw-graph-view";

function stored(): GraphViewMode {
  if (typeof window === "undefined") return "space";
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "flat"
      ? "flat"
      : "space";
  } catch {
    return "space";
  }
}

// 3D unless the user chose the flat view; the choice is remembered per
// browser.
export function useGraphViewMode(): [
  GraphViewMode,
  (mode: GraphViewMode) => void,
] {
  const [mode, setMode] = useState<GraphViewMode>(stored);
  const choose = useCallback((next: GraphViewMode) => {
    setMode(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      return;
    }
  }, []);
  return [mode, choose];
}
