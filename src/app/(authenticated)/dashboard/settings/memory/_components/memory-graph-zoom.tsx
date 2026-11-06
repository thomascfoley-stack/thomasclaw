"use client";

import { Maximize, RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import { Button } from "~/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "~/components/ui/tooltip";

export function MemoryGraphZoom({
  onZoomIn,
  onZoomOut,
  onFit,
  onReset,
}: {
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFit: () => void;
  onReset: () => void;
}) {
  const controls = [
    { label: "Zoom in", icon: ZoomIn, onClick: onZoomIn },
    { label: "Zoom out", icon: ZoomOut, onClick: onZoomOut },
    { label: "Fit to screen", icon: Maximize, onClick: onFit },
    { label: "Reset view and filters", icon: RotateCcw, onClick: onReset },
  ];
  return (
    <div className="bg-background/90 border-border flex flex-col overflow-hidden rounded-lg border shadow-sm backdrop-blur">
      {controls.map(({ label, icon: Icon, onClick }) => (
        <Tooltip key={label}>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="size-10 rounded-none sm:size-9"
              onClick={onClick}
              aria-label={label}
            >
              <Icon className="size-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="left">{label}</TooltipContent>
        </Tooltip>
      ))}
    </div>
  );
}
