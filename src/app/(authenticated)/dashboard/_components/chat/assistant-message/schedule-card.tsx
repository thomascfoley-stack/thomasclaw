"use client";

import { useState } from "react";
import { CalendarClock } from "lucide-react";
import { Button } from "~/components/ui/button";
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

const COLLAPSED_ROWS = 4;

export function ScheduleCard({ data, onOpenDetails }: ScheduleCardProps) {
  const [showAll, setShowAll] = useState(false);
  const isList = data.action === "list";
  const jobs =
    isList && !showAll ? data.jobs.slice(0, COLLAPSED_ROWS) : data.jobs;
  const hidden = data.jobs.length - jobs.length;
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
        {jobs.map((job) => (
          <ScheduleJobRow key={job.jobId} job={job} compact={isList} />
        ))}
      </div>
      {isList && data.jobs.length > COLLAPSED_ROWS && (
        <div className="border-border border-t p-1">
          <Button
            variant="ghost"
            size="sm"
            className="text-muted-foreground w-full"
            onClick={() => setShowAll((open) => !open)}
          >
            {showAll ? "Show fewer" : `Show ${hidden} more`}
          </Button>
        </div>
      )}
    </div>
  );
}
