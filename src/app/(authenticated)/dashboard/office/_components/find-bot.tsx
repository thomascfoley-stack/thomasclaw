"use client";

import { useState } from "react";
import { Search } from "lucide-react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/ui/popover";
import { BotFace } from "./bot-face";
import { STATUS_SHORT, type OfficeBot } from "./office-model";
import { StatusDot } from "./status-dot";

type FindableBot = Pick<OfficeBot, "id" | "name" | "team" | "status" | "look">;

// Search the floor by name or room; picking a bot selects it and the map
// pans to where it is.
export function FindBot({
  bots,
  onPick,
}: {
  bots: FindableBot[];
  onPick: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const matches = bots
    .filter(
      (b) =>
        !needle ||
        b.name.toLowerCase().includes(needle) ||
        b.team.toLowerCase().includes(needle),
    )
    .sort((a, b) => a.name.localeCompare(b.name));

  const pick = (id: string) => {
    setOpen(false);
    setQuery("");
    onPick(id);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="h-10 gap-1.5 px-2.5 md:h-8 md:px-2"
          aria-label="Find a bot"
        >
          <Search className="size-4" />
          <span className="hidden sm:inline">Find</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="bg-popover w-72 p-0">
        <form
          className="border-b p-2"
          onSubmit={(e) => {
            e.preventDefault();
            const first = matches[0];
            if (first) pick(first.id);
          }}
        >
          <Input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find a bot or a room"
            aria-label="Find a bot or a room"
            className="h-10 md:h-8"
          />
        </form>
        {matches.length === 0 ? (
          <p className="text-muted-foreground p-3 text-sm">
            Nobody by that name on this floor.
          </p>
        ) : (
          <ul className="max-h-72 overflow-y-auto p-1">
            {matches.map((bot) => (
              <li key={bot.id}>
                <button
                  type="button"
                  onClick={() => pick(bot.id)}
                  className="hover:bg-accent focus-visible:bg-accent flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none md:min-h-9"
                >
                  <StatusDot status={bot.status} />
                  <BotFace bot={bot} size={22} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">
                      {bot.name}
                    </span>
                    <span className="text-muted-foreground block truncate text-xs">
                      {bot.team} · {STATUS_SHORT[bot.status]}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}
