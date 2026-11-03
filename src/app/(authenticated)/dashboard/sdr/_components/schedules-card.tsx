import { CheckCircle2, CircleAlert } from "lucide-react";
import type { RouterOutputs } from "~/clients/trpc";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";

type Overview = RouterOutputs["sdr"]["getOverview"];

export function SchedulesCard({ overview }: { overview: Overview }) {
  const byLane = new Map(overview.schedules?.map((s) => [s.lane, s]) ?? []);
  return (
    <Card className="gap-4">
      <CardHeader>
        <CardTitle className="text-base">Scheduling</CardTitle>
        <CardDescription>
          {overview.configured.qstash
            ? "QStash fires each lane on its Pacific schedule. The daily Vercel cron (14:00 UTC) is the backstop: it runs a lane's missed slot once and re-arms these schedules."
            : "QStash is not set up, so only the daily backstop (14:00 UTC) runs lanes: one missed slot per lane a day."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        {overview.lanes.map((lane) => {
          const s = byLane.get(lane.lane);
          const ok = !!s && s.installed && s.upToDate && !s.isPaused;
          return (
            <p key={lane.lane} className="flex items-start gap-2">
              {ok ? (
                <CheckCircle2 className="text-primary mt-0.5 size-4 shrink-0" />
              ) : (
                <CircleAlert className="text-chart-4 mt-0.5 size-4 shrink-0" />
              )}
              <span className="min-w-0 break-words">
                {lane.label}: <code className="text-xs">{lane.cron}</code> PT
                {overview.configured.qstash
                  ? ok
                    ? " · QStash schedule installed"
                    : " · QStash schedule missing (the next backstop installs it)"
                  : ""}
              </span>
            </p>
          );
        })}
      </CardContent>
    </Card>
  );
}
