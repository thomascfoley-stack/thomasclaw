import { Activity } from "lucide-react";
import type { RouterOutputs } from "~/clients/trpc";
import { EmptyState } from "~/components/core/empty-state";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import { barWidthPct, plural } from "./radar-format";

type CompetitorActivity = RouterOutputs["radar"]["getSummary"]["byCompetitor"];

export function CompetitorActivityCard({
  byCompetitor,
  windowLabel,
}: {
  byCompetitor: CompetitorActivity;
  windowLabel: string;
}) {
  const max = byCompetitor.reduce((m, c) => Math.max(m, c.signals), 0);

  return (
    <Card className="h-full gap-4">
      <CardHeader>
        <CardTitle className="text-base">Competitor activity</CardTitle>
        <CardDescription>
          {`Signals by competitor, ${windowLabel}`}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {byCompetitor.length === 0 ? (
          <EmptyState
            icon={Activity}
            title="No competitor activity"
            description={`No rep engaged with a technical author in the ${windowLabel}.`}
          />
        ) : (
          <ul className="space-y-3">
            {byCompetitor.map((c) => (
              <li key={c.competitorId} className="space-y-1.5">
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="truncate font-medium">{c.name}</span>
                  <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                    {`${plural(c.signals, "signal", "signals")} · ${plural(
                      c.companies,
                      "company",
                      "companies",
                    )}`}
                  </span>
                </div>
                <div
                  className="bg-muted h-2 w-full overflow-hidden rounded-full"
                  role="presentation"
                >
                  <div
                    className="bg-primary h-full rounded-full"
                    style={{ width: `${barWidthPct(c.signals, max)}%` }}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
