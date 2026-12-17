"use client";

import { useState } from "react";
import { CircleHelp, Lightbulb } from "lucide-react";
import { Button } from "~/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/ui/popover";
import { StatusDot } from "./status-dot";

const PLACES: [string, string][] = [
  ["Owl", "one of your agents, in its colour and outfit"],
  ["Person", "a bot from outside, or you"],
  ["Dot on a name tag", "that bot's status, in the colours above"],
  ["Pills on a room sign", "how many there are working, waiting, blocked"],
  ["Gold arrow", "the bot you have open"],
  ["Desk, typing", "working on something now"],
  ["Hand up, blue bubble", "waiting on you"],
  ["Arms up, red bubble", "blocked on an error"],
  ["Kitchen, lounge, yard", "idle, taking a break"],
  ["Nap room", "idle for over an hour"],
  ["Tennis court", "the two idle longest"],
  ["Empty desk, dark screen", "offline"],
  ["Check mark and confetti", "just finished its work"],
  ["Blue ring", "something new is waiting on you"],
  ["Out back at the dumpster", "the smoke break, everyone talking"],
  [
    "File cabinets",
    "a scheduled task; open drawer = running, padlock = paused",
  ],
  ["Cabinet by a desk", "a task that belongs to that agent"],
  ["Server racks", "a connected source; lights chase while syncing"],
];

const KEYS: [string, string][] = [
  ["Click / tap", "open a bot, or walk there"],
  ["Arrows / WASD", "walk"],
  ["Enter", "open the bot next to you"],
  ["Esc", "close the open bot"],
  ["Drag", "pan the map"],
  ["⌘ or Ctrl + scroll, pinch", "zoom where you point"],
  ["Find", "search for a bot and jump to it"],
];

export function OfficeLegend({ onShowTips }: { onShowTips?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="h-10 gap-1.5 px-2.5 md:h-8 md:px-2"
          aria-label="How to read the office"
        >
          <CircleHelp className="size-4" />
          <span className="hidden sm:inline">Guide</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="max-h-[min(70dvh,var(--radix-popover-content-available-height))] w-80 max-w-[calc(100vw-2rem)] overflow-y-auto p-0"
      >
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
        {onShowTips && (
          <div className="border-t px-4 py-3">
            <Button
              variant="outline"
              size="sm"
              className="h-10 w-full md:h-8"
              onClick={() => {
                setOpen(false);
                onShowTips();
              }}
            >
              <Lightbulb className="size-4" />
              Show tips
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
