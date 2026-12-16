"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { cn } from "~/lib/utils";
import {
  SETTINGS_TABS,
  settingsHref,
  type SettingsTabId,
} from "./settings-tabs";

export function SettingsNav({
  active,
  onSelect,
}: {
  active: SettingsTabId;
  onSelect: (tab: SettingsTabId) => void;
}) {
  const navRef = useRef<HTMLElement>(null);

  // On a phone the strip scrolls sideways: bring the open tab to its middle.
  // Not scrollIntoView, which can also pull the page back up from a #section.
  useEffect(() => {
    const nav = navRef.current;
    const tab = nav?.querySelector('[aria-current="page"]');
    if (!nav || !tab) return;
    const strip = nav.getBoundingClientRect();
    const box = tab.getBoundingClientRect();
    nav.scrollLeft +=
      box.left + box.width / 2 - (strip.left + strip.width / 2);
  }, [active]);

  return (
    <nav
      ref={navRef}
      aria-label="Settings sections"
      className="-mx-4 overflow-x-auto px-4 md:sticky md:top-6 md:mx-0 md:w-56 md:shrink-0 md:self-start md:overflow-visible md:px-0"
    >
      <ul className="flex gap-1 md:flex-col">
        {SETTINGS_TABS.map((tab) => {
          const isActive = tab.id === active;
          const Icon = tab.icon;
          return (
            <li key={tab.id} className="shrink-0">
              <Link
                href={settingsHref(tab.id)}
                scroll={false}
                aria-current={isActive ? "page" : undefined}
                onClick={(event) => {
                  if (event.metaKey || event.ctrlKey || event.shiftKey) return;
                  event.preventDefault();
                  onSelect(tab.id);
                }}
                className={cn(
                  "focus-visible:ring-ring flex h-11 items-center gap-2 rounded-md px-3 text-sm font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-2 md:h-10",
                  isActive
                    ? "bg-accent text-accent-foreground"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="md:hidden">{tab.short}</span>
                <span className="hidden md:inline">{tab.label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
