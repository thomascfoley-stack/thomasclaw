"use client";

import { useSyncExternalStore } from "react";
import { macAppPlace, type MacAppPlace } from "./mac-app";

const STANDALONE = "(display-mode: standalone)";

function subscribe(onChange: () => void): () => void {
  const query = window.matchMedia(STANDALONE);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function snapshot(): MacAppPlace {
  return macAppPlace({
    userAgent: navigator.userAgent,
    standalone: window.matchMedia(STANDALONE).matches,
    maxTouchPoints: navigator.maxTouchPoints,
  });
}

// Where the viewer is, read in the browser; null while rendering on the
// server, which cannot know.
export function useMacAppPlace(): MacAppPlace | null {
  return useSyncExternalStore(subscribe, snapshot, () => null);
}
