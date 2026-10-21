"use client";

import type { RouterOutputs } from "~/clients/trpc";
import dayjs from "~/lib/dayjs";
import { Button } from "~/components/ui/button";
import { RADAR_WINDOW_LABELS } from "~/server/radar/config";
import type { RadarWindow } from "~/server/radar/types";
import { SignalLineRow } from "./signal-line-row";

type Days = RouterOutputs["radar"]["getAccount"]["days"];

// The account's counted signals in the window, grouped by PT day, newest
// first (docs/radar-redesign-plan.md 5.6).
export function AccountTimeline({
  days,
  window,
  truncated,
  onAllTime,
}: {
  days: Days;
  window: RadarWindow;
  truncated: boolean;
  onAllTime: () => void;
}) {
  return (
    <section aria-labelledby="account-timeline-heading" className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h3 id="account-timeline-heading" className="text-sm font-medium">
          {`Timeline · ${RADAR_WINDOW_LABELS[window].label}`}
        </h3>
        {window !== "all" && (
          <Button variant="ghost" size="sm" onClick={onAllTime}>
            All time
          </Button>
        )}
      </div>
      {days.length === 0 ? (
        <p className="text-muted-foreground text-xs">
          No counted signals in this window.
        </p>
      ) : (
        <ol className="space-y-3">
          {days.map((day) => (
            <li key={day.day} className="space-y-2">
              <p className="text-muted-foreground text-xs font-medium">
                {day.label}
              </p>
              <ul className="border-border space-y-2 border-l pl-3">
                {day.signals.map((s) => (
                  <li key={s.id} className="flex min-w-0 items-start gap-2">
                    <span className="text-muted-foreground mt-0.5 w-16 shrink-0 text-xs tabular-nums">
                      {dayjs(s.actedAt).format("h:mm A")}
                    </span>
                    <SignalLineRow
                      signal={s}
                      showTime={false}
                      className="min-w-0 flex-1"
                    />
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      )}
      {truncated && (
        <p className="text-muted-foreground text-xs">Showing the newest 300.</p>
      )}
    </section>
  );
}
