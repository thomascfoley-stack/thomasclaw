"use client";

import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

export type GraphViewMode = "space" | "flat";

const MODES = [
  { mode: "space", label: "3D" },
  { mode: "flat", label: "2D" },
] as const;

// Walk through the graph in 3D, or read it flat.
export function GraphViewModeSwitch({
  mode,
  onChange,
}: {
  mode: GraphViewMode;
  onChange: (mode: GraphViewMode) => void;
}) {
  return (
    <div
      role="group"
      aria-label="Graph view"
      className="bg-background/90 border-border flex flex-col overflow-hidden rounded-lg border shadow-sm backdrop-blur"
    >
      {MODES.map(({ mode: value, label }) => (
        <Button
          key={value}
          type="button"
          variant="ghost"
          size="icon"
          aria-pressed={mode === value}
          onClick={() => onChange(value)}
          className={cn(
            "size-10 rounded-none text-xs sm:size-9",
            mode === value
              ? "bg-accent text-foreground"
              : "text-muted-foreground",
          )}
        >
          {label}
        </Button>
      ))}
    </div>
  );
}
