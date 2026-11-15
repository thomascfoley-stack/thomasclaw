"use client";

import { Box, Waypoints } from "lucide-react";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

export type GraphViewMode = "space" | "flat";

const MODES = [
  { mode: "space", label: "3D", icon: Box },
  { mode: "flat", label: "2D", icon: Waypoints },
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
      className="bg-background/90 border-border flex overflow-hidden rounded-lg border shadow-sm backdrop-blur"
    >
      {MODES.map(({ mode: value, label, icon: Icon }) => (
        <Button
          key={value}
          type="button"
          variant="ghost"
          size="sm"
          aria-pressed={mode === value}
          onClick={() => onChange(value)}
          className={cn(
            "h-10 gap-1.5 rounded-none px-2.5 text-xs sm:h-9",
            mode === value
              ? "bg-accent text-foreground"
              : "text-muted-foreground",
          )}
        >
          <Icon className="size-3.5" />
          {label}
        </Button>
      ))}
    </div>
  );
}
