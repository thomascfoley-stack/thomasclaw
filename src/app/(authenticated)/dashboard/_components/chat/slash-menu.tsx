"use client";

import { cn } from "~/lib/utils";
import type { SlashCommand } from "./slash-commands";

interface SlashMenuProps {
  commands: SlashCommand[];
  activeIndex: number;
  onPick: (command: SlashCommand) => void;
  onHover: (index: number) => void;
}

export function SlashMenu({
  commands,
  activeIndex,
  onPick,
  onHover,
}: SlashMenuProps) {
  return (
    <div
      role="listbox"
      id="composer-shortcuts"
      aria-label="Shortcuts"
      className="border-border bg-popover text-popover-foreground absolute right-0 bottom-full left-0 z-20 mb-2 max-h-64 overflow-y-auto rounded-xl border p-1 shadow-lg"
    >
      {commands.map((command, index) => (
        <button
          key={command.name}
          type="button"
          role="option"
          aria-selected={index === activeIndex}
          onMouseDown={(event) => event.preventDefault()}
          onMouseEnter={() => onHover(index)}
          onClick={() => onPick(command)}
          className={cn(
            "flex min-h-11 w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm transition-colors md:min-h-0",
            index === activeIndex && "bg-accent text-accent-foreground",
          )}
        >
          <span className="font-mono text-xs font-medium">/{command.name}</span>
          <span className="text-muted-foreground min-w-0 truncate">
            {command.hint}
          </span>
        </button>
      ))}
    </div>
  );
}
