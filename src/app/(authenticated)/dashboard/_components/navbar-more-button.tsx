"use client";

import { useState } from "react";
import Link from "next/link";
import {
  LogOut,
  Moon,
  MoreHorizontal,
  Sun,
  type LucideIcon,
} from "lucide-react";
import { useTheme } from "next-themes";
import { Button } from "~/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/ui/popover";
import { cn } from "~/lib/utils";
import { logOut } from "./log-out";

const ROW =
  "hover:bg-accent focus-visible:ring-ring/50 flex min-h-11 w-full items-center gap-3 rounded-md px-3 text-left text-sm transition-colors outline-none focus-visible:ring-2";

interface NavbarMoreButtonProps {
  items: { href: string; label: string; icon: LucideIcon; active: boolean }[];
  className?: string;
}

// What a phone's top bar has no room for, by name: the other pages, the theme
// and log out.
export function NavbarMoreButton({ items, className }: NavbarMoreButtonProps) {
  const [open, setOpen] = useState(false);
  const { resolvedTheme, setTheme } = useTheme();
  const dark = resolvedTheme === "dark";
  const ThemeIcon = dark ? Sun : Moon;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label="More"
          className={className}
        >
          <MoreHorizontal className="size-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        side="bottom"
        align="end"
        aria-label="More"
        className="w-56 p-1"
      >
        <ul>
          {items.map(({ href, label, icon: Icon, active }) => (
            <li key={href}>
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(ROW, active && "bg-accent")}
                onClick={() => setOpen(false)}
              >
                <Icon className="text-muted-foreground size-4" />
                {label}
              </Link>
            </li>
          ))}
          <li>
            <button
              type="button"
              className={ROW}
              onClick={() => setTheme(dark ? "light" : "dark")}
            >
              <ThemeIcon className="text-muted-foreground size-4" />
              {dark ? "Light theme" : "Dark theme"}
            </button>
          </li>
          <li>
            <button type="button" className={ROW} onClick={() => void logOut()}>
              <LogOut className="text-muted-foreground size-4" />
              Log out
            </button>
          </li>
        </ul>
      </PopoverContent>
    </Popover>
  );
}
