"use client";

import { HeartPulse } from "lucide-react";
import { cn } from "~/lib/utils";
import { relative, stamp, type OfficeBot } from "./office-model";

// An agent's own periodic check: whether it is on, and when it last ran
// and runs next. Heartbeats are not tasks, so they have no cabinet.
export function HeartbeatLine({
  heartbeat,
  nowMs,
}: {
  heartbeat: NonNullable<OfficeBot["heartbeat"]> | null;
  nowMs: number;
}) {
  const on = heartbeat?.enabled === true;
  const last = heartbeat?.lastRunAt
    ? relative(heartbeat.lastRunAt, nowMs) || stamp(heartbeat.lastRunAt)
    : "not yet";
  return (
    <div className="flex items-start gap-2.5 rounded-lg border px-3 py-2">
      <HeartPulse
        aria-hidden
        className={cn(
          "mt-0.5 size-4 shrink-0",
          on ? "text-chart-2" : "text-muted-foreground",
        )}
      />
      <div className="min-w-0 text-sm">
        <p className="font-medium">{on ? "Heartbeat on" : "Heartbeat off"}</p>
        <p className="text-muted-foreground text-xs leading-snug">
          {on
            ? `Last check ${last}${
                heartbeat?.nextRunAt
                  ? `, next ${stamp(heartbeat.nextRunAt)}`
                  : ""
              }.`
            : "Turn it on in this agent's Setup and it checks its own work every hour."}
        </p>
        {on && heartbeat?.lastError && (
          <p className="text-destructive mt-0.5 text-xs break-words">
            Last check failed: {heartbeat.lastError}
          </p>
        )}
      </div>
    </div>
  );
}
