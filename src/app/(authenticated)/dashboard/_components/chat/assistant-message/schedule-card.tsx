"use client";

import { CalendarClock } from "lucide-react";
import type {
  ScheduleCardAction,
  ScheduleCardData,
} from "../../tool-results/schedule/schema";
import { ScheduleJobRow } from "./schedule-job-row";

const TITLES: Record<ScheduleCardAction, string> = {
  created: "Scheduled",
  updated: "Schedule changed",
  paused: "Schedule paused",
  resumed: "Schedule resumed",
  deleted: "Schedule deleted",
  list: "Your scheduled tasks",
};

interface ScheduleCardProps {
  data: ScheduleCardData;
  onOpenDetails: () => void;
}

export function ScheduleCard({ data, onOpenDetails }: ScheduleCardProps) {
  return (
    <div className="border-border bg-card w-full max-w-xl overflow-hidden rounded-xl border">
      <div className="border-border flex items-center justify-between gap-2 border-b px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <CalendarClock className="text-primary size-4 shrink-0" />
          <span className="truncate text-sm font-medium">
            {TITLES[data.action]}
            {data.action === "list" ? ` (${data.jobs.length})` : ""}
          </span>
        </div>
        <button
          type="button"
          onClick={onOpenDetails}
          className="text-muted-foreground hover:text-foreground shrink-0 text-xs transition-colors"
        >
          Details
        </button>
      </div>
      <div className="divide-border divide-y">
        {data.jobs.map((job) => (
          <ScheduleJobRow key={job.jobId} job={job} />
        ))}
      </div>
    </div>
  );
}
