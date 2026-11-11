"use client";

import { useState, useEffect } from "react";
import { THINKING_WORDS } from "./thinking-words";

interface ThinkingIndicatorProps {
  // What the run is doing right now, when known; replaces the flavor word.
  label?: string;
}

export function ThinkingIndicator({ label }: ThinkingIndicatorProps) {
  const [index, setIndex] = useState(0);
  const [seconds, setSeconds] = useState(0);

  useEffect(() => {
    const startedAt = Date.now();
    const interval = setInterval(() => {
      setSeconds(Math.round((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    const interval = setInterval(() => {
      setIndex((i) => (i + 1) % THINKING_WORDS.length);
    }, 2500);
    return () => clearInterval(interval);
  }, []);

  return (
    <div className="flex items-center gap-2 py-2" role="status">
      <span
        aria-hidden="true"
        className="bg-primary size-2 shrink-0 animate-pulse rounded-full"
      />
      {/* The rotating word is decorative flavor; announce a stable label
          instead of re-reading every 2.5s tick. */}
      <span className="sr-only">Assistant is thinking</span>
      <span
        aria-hidden="true"
        className="text-shimmer text-sm font-medium motion-reduce:animate-none"
      >
        {label ?? `${THINKING_WORDS[index]}...`}
      </span>
      {seconds >= 5 && (
        <span
          aria-hidden="true"
          className="text-muted-foreground/60 text-xs tabular-nums"
        >
          {seconds}s
        </span>
      )}
    </div>
  );
}
