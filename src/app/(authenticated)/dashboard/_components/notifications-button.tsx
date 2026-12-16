"use client";

import Link from "next/link";
import { useState } from "react";
import { Bell, CalendarClock, KeyRound, Sparkles } from "lucide-react";
import { Button } from "~/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/ui/popover";
import { cn } from "~/lib/utils";
import { useSetupNotices } from "./use-setup-notices";

const ICONS = {
  "ai-key": Sparkles,
  "composio-key": KeyRound,
  "auto-runs": CalendarClock,
  yearly: CalendarClock,
};

const TONES = {
  error: "text-destructive",
  warning: "text-chart-4",
  info: "text-muted-foreground",
};

interface NotificationsButtonProps {
  side: "right" | "bottom";
  className?: string;
}

// The bell in the navigation: account problems that need the user, such as a
// missing key, listed in a popover instead of a banner over the page.
export function NotificationsButton({
  side,
  className,
}: NotificationsButtonProps) {
  const notices = useSetupNotices();
  const [open, setOpen] = useState(false);
  const count = notices.length;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={count > 0 ? `Notifications (${count})` : "Notifications"}
          title="Notifications"
          className={cn("relative", className)}
        >
          <Bell className="size-4" />
          {count > 0 && (
            <span
              aria-hidden
              className="bg-primary ring-sidebar absolute top-1.5 right-1.5 size-2 rounded-full ring-2"
            />
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        side={side}
        align={side === "right" ? "end" : "end"}
        className="w-[min(22rem,calc(100vw-1.5rem))] p-0"
      >
        <div className="border-border flex items-center justify-between border-b px-3 py-2.5">
          <p className="text-sm font-medium">Notifications</p>
          {count > 0 && (
            <span className="text-muted-foreground text-xs tabular-nums">
              {count}
            </span>
          )}
        </div>
        {count === 0 ? (
          <p className="text-muted-foreground px-3 py-6 text-center text-sm">
            Nothing needs you.
          </p>
        ) : (
          <ul className="divide-border divide-y">
            {notices.map((notice) => {
              const Icon = ICONS[notice.id];
              return (
                <li key={notice.id} className="flex gap-3 px-3 py-3">
                  <Icon
                    className={cn(
                      "mt-0.5 size-4 shrink-0",
                      TONES[notice.tone],
                    )}
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="text-sm font-medium">{notice.title}</p>
                    <p className="text-muted-foreground text-xs leading-relaxed break-words">
                      {notice.detail}
                    </p>
                    <div className="mt-1 flex gap-1">
                      <Button
                        asChild
                        variant="outline"
                        size="sm"
                        className="h-7 px-2.5 text-xs"
                      >
                        <Link href={notice.href} onClick={() => setOpen(false)}>
                          {notice.action}
                        </Link>
                      </Button>
                      {notice.onDismiss && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="text-muted-foreground"
                          onClick={notice.onDismiss}
                        >
                          Dismiss
                        </Button>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}
