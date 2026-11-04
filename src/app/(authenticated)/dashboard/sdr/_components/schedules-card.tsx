import { CheckCircle2, CircleAlert } from "lucide-react";
import type { RouterOutputs } from "~/clients/trpc";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import { laneRank } from "./sdr-format";

type Overview = RouterOutputs["sdr"]["getOverview"];

// Each lane's schedule and whether QStash has it. The schedules themselves
// are edited on the lane cards.
export function SchedulesCard({ overview }: { overview: Overview }) {
  const byLane = new Map(overview.schedules?.map((s) => [s.lane, s]) ?? []);
  const lanes = [...overview.lanes].sort(
    (a, b) => laneRank(a.lane) - laneRank(b.lane),
  );
  return (
    <Card className="gap-4">
      <CardHeader>
        <CardTitle className="text-base">Schedules</CardTitle>
        <CardDescription>
          {overview.configured.qstash
            ? "QStash fires each lane on its Pacific schedule. The daily Vercel cron (14:00 UTC) is the backstop: it runs a lane's missed slot once and re-arms these. Change a lane's schedule from its card."
            : "QStash is not set up, so only the daily backstop (14:00 UTC) runs lanes: one missed slot per lane a day."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        {lanes.map((lane) => {
          const s = byLane.get(lane.lane);
          const ok = !!s && s.installed && s.upToDate && !s.isPaused;
          return (
            <p key={lane.lane} className="flex items-start gap-2">
              {!overview.configured.qstash || ok ? (
                <CheckCircle2
                  aria-hidden="true"
                  className="text-primary mt-0.5 size-4 shrink-0"
                />
              ) : (
                <CircleAlert
                  aria-hidden="true"
                  className="text-chart-4 mt-0.5 size-4 shrink-0"
                />
              )}
              <span className="min-w-0 break-words">
                <span className="font-medium">{lane.label}</span>:{" "}
                {lane.scheduleLabel}{" "}
                <code className="text-muted-foreground text-xs">
                  {lane.cron}
                </code>
                {overview.configured.qstash
                  ? ok
                    ? ""
                    : s?.installed
                      ? " · QStash has an older schedule; the next save or backstop updates it"
                      : " · not in QStash yet; the next backstop installs it"
                  : ""}
              </span>
            </p>
          );
        })}
      </CardContent>
    </Card>
  );
}
