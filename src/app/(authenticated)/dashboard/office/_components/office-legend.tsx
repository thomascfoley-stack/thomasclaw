"use client";

import { CircleHelp } from "lucide-react";
import { Button } from "~/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/ui/popover";
import { StatusDot } from "./status-dot";

const PLACES: [string, string][] = [
  ["Desk, typing", "working on something now"],
  ["Hand up, blue bubble", "waiting on you"],
  ["Arms up, red bubble", "blocked on an error"],
  ["Kitchen, lounge, yard", "idle, taking a break"],
  ["Nap room", "idle for over an hour"],
  ["Tennis court", "the two idle longest"],
  ["Empty desk, dark screen", "offline"],
  ["File cabinet", "a scheduled task; open drawer = running"],
  ["Data rack", "a connected source; lights chase while syncing"],
];

const KEYS: [string, string][] = [
  ["Click / tap", "open a bot, or walk there"],
  ["Arrows / WASD", "walk"],
  ["Enter", "open the bot next to you"],
  ["Drag", "pan the map"],
  ["⌘ or Ctrl + scroll", "zoom"],
];

export function OfficeLegend() {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="h-8 gap-1.5 px-2"
          aria-label="How to read the office"
        >
          <CircleHelp className="size-4" />
          <span className="hidden sm:inline">Guide</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <div className="border-b px-4 py-3">
          <h3 className="font-heading text-sm font-semibold">
            Reading the floor
          </h3>
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-xs">
            <div className="contents">
              <dt className="flex items-center gap-1.5 whitespace-nowrap">
                <StatusDot status="working" />
                <StatusDot status="waiting" />
                <StatusDot status="blocked" />
                <StatusDot status="idle" />
              </dt>
              <dd className="text-muted-foreground">
                working · waiting on you · blocked · idle
              </dd>
            </div>
            {PLACES.map(([what, means]) => (
              <div key={what} className="contents">
                <dt className="font-medium whitespace-nowrap">{what}</dt>
                <dd className="text-muted-foreground">{means}</dd>
              </div>
            ))}
          </dl>
        </div>
        <div className="px-4 py-3">
          <h3 className="font-heading text-sm font-semibold">Controls</h3>
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-xs">
            {KEYS.map(([key, does]) => (
              <div key={key} className="contents">
                <dt className="font-medium whitespace-nowrap">{key}</dt>
                <dd className="text-muted-foreground">{does}</dd>
              </div>
            ))}
          </dl>
        </div>
      </PopoverContent>
    </Popover>
  );
}
