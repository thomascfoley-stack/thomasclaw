"use client";

import { useEffect, useState, type ReactNode } from "react";
import { PanelRightClose, PanelRightOpen } from "lucide-react";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

const PANEL_KEY = "office:panel";

// The office page's frame: the map fills it edge to edge, the header floats
// over the map's top-left corner, and the side panel folds away to give the
// map the whole window. Below lg the header sits above the map and the
// panel's cards follow under it.
export function OfficeShell({
  header,
  map,
  panel,
  badge = 0,
  openFor,
  onFold,
}: {
  header: ReactNode;
  map: ReactNode;
  panel: ReactNode;
  // Shown on the panel's button while it is folded away.
  badge?: number;
  // Something the panel must show (a selected bot): it unfolds for it.
  openFor?: string | null;
  // Folding puts away what was being shown, so picking it again reopens.
  onFold?: () => void;
}) {
  const [open, setOpen] = useState(true);

  useEffect(() => {
    try {
      if (localStorage.getItem(PANEL_KEY) === "0") setOpen(false);
    } catch {
      setOpen(true);
    }
  }, []);

  useEffect(() => {
    if (openFor) setOpen(true);
  }, [openFor]);

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (!next) onFold?.();
    try {
      localStorage.setItem(PANEL_KEY, next ? "1" : "0");
    } catch {
      // Private mode: the panel just opens again next time.
    }
  };

  return (
    <div className="flex flex-col lg:h-full lg:min-h-[540px] lg:flex-row">
      <div className="relative flex min-w-0 flex-col lg:flex-1">
        <div className="z-20 flex flex-col gap-2 p-3 lg:pointer-events-none lg:absolute lg:top-0 lg:right-14 lg:left-0 lg:items-start lg:[&>*]:pointer-events-auto lg:[&>*]:max-w-full">
          {header}
        </div>
        <div className="relative h-[68dvh] min-h-[380px] lg:h-full lg:min-h-0">
          {map}
        </div>
        <Button
          variant="outline"
          size="icon"
          className="bg-card/95 absolute top-3 right-3 z-20 hidden size-9 shadow-lg backdrop-blur lg:inline-flex"
          aria-label={open ? "Hide the side panel" : "Show the side panel"}
          aria-expanded={open}
          onClick={toggle}
        >
          {open ? (
            <PanelRightClose className="size-4" />
          ) : (
            <PanelRightOpen className="size-4" />
          )}
          {!open && badge > 0 && (
            <span className="bg-primary text-primary-foreground absolute -top-1.5 -right-1.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-semibold tabular-nums">
              {badge}
            </span>
          )}
        </Button>
      </div>
      <aside
        aria-label="Office panel"
        className={cn(
          "bg-background flex min-w-0 flex-col gap-3 p-3 lg:w-[360px] lg:shrink-0 lg:overflow-y-auto lg:border-l",
          !open && "lg:hidden",
        )}
      >
        {panel}
      </aside>
    </div>
  );
}
