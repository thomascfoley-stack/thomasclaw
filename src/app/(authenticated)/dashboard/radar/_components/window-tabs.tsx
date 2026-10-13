"use client";

import { Tabs, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { RADAR_WINDOW_LABELS } from "~/server/radar/config";
import { RADAR_WINDOWS, type RadarWindow } from "~/server/radar/types";
import { parseRadarWindow } from "./radar-format";

export function WindowTabs({
  value,
  onChange,
}: {
  value: RadarWindow;
  onChange: (window: RadarWindow) => void;
}) {
  return (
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
  );
}
