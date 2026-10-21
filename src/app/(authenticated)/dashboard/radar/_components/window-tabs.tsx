"use client";

import { Tabs, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { RADAR_WINDOW_LABELS } from "~/server/radar/config";
import { RADAR_WINDOWS, type RadarWindow } from "~/server/radar/types";
import { parseRadarWindow } from "./radar-format";

// Every window counts back from the last finalized scan, not from now
// (docs/competitor-radar.md D5); the helper line says so.
export function windowAnchorText(
  window: RadarWindow,
  asOfLabel: string | null | undefined,
): string | null {
  if (!asOfLabel) return null;
  return window === "all"
    ? "Across every scan"
    : `Counted back from the ${asOfLabel} scan`;
}

export function WindowTabs({
  value,
  onChange,
  asOfLabel,
}: {
  value: RadarWindow;
  onChange: (window: RadarWindow) => void;
  asOfLabel?: string | null;
}) {
  const anchor = windowAnchorText(value, asOfLabel);

  return (
    <div className="space-y-1">
      <Tabs
        value={value}
        onValueChange={(v) => onChange(parseRadarWindow(v))}
        aria-label="Time window"
      >
        <TabsList className="w-full sm:w-fit">
          {RADAR_WINDOWS.map((w) => (
            <TabsTrigger
              key={w}
              value={w}
              className="px-2 text-xs sm:px-3 sm:text-sm"
            >
              {RADAR_WINDOW_LABELS[w].button}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      {anchor && <p className="text-muted-foreground text-xs">{anchor}</p>}
    </div>
  );
}
