"use client";

import { Activity, ChevronDown } from "lucide-react";
import type { RouterOutputs } from "~/clients/trpc";
import { EmptyState } from "~/components/core/empty-state";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "~/components/ui/collapsible";
import { cn } from "~/lib/utils";
import { barWidthPct, plural } from "./radar-format";

type CompetitorActivity = RouterOutputs["radar"]["getSummary"]["byCompetitor"];

// Competitor pressure (docs/radar-redesign-plan.md 5.7): one single-hue bar
// per competitor; clicking one filters the queue.
export function CompetitorPressure({
  byCompetitor,
  windowLabel,
  selectedSlug,
  onToggle,
  defaultOpen,
}: {
  byCompetitor: CompetitorActivity;
  windowLabel: string;
  selectedSlug: string | null;
  onToggle: (slug: string) => void;
  defaultOpen: boolean;
}) {
  const max = byCompetitor.reduce((m, c) => Math.max(m, c.signals), 0);

  return (
    <Collapsible defaultOpen={defaultOpen} className="group/pressure">
      <Card className="gap-3 py-4">
        <CollapsibleTrigger asChild>
          <button
            type="button"
            className="w-full text-left"
            aria-label="Toggle competitor pressure"
          >
            <CardHeader className="flex flex-row items-start justify-between gap-2 px-4">
              <div className="min-w-0 space-y-1">
                <CardTitle className="text-base">Competitor pressure</CardTitle>
                <CardDescription>
                  {`Signals by competitor, ${windowLabel}`}
                </CardDescription>
              </div>
              <ChevronDown
                className="text-muted-foreground duration-base mt-1 size-4 shrink-0 transition-transform group-data-[state=open]/pressure:rotate-180"
                aria-hidden="true"
              />
            </CardHeader>
          </button>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <CardContent className="px-4">
            {byCompetitor.length === 0 ? (
              <EmptyState
                icon={Activity}
                title="No competitor activity"
                description={`No rep engaged with a technical author in ${windowLabel}.`}
              />
            ) : (
              <ul className="space-y-1">
                {byCompetitor.map((c) => {
                  const selected = c.slug === selectedSlug;
                  return (
                    <li key={c.competitorId}>
                      <button
                        type="button"
                        onClick={() => onToggle(c.slug)}
                        aria-pressed={selected}
                        className={cn(
                          "hover:bg-accent/40 flex min-h-11 w-full flex-col justify-center gap-1 rounded-md px-2 py-1.5 text-left transition-colors",
                          selected && "text-primary",
                        )}
                      >
                        <span className="flex items-baseline justify-between gap-3 text-sm">
                          <span className="truncate font-medium">{c.name}</span>
                          <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                            {`${plural(c.signals, "signal", "signals")} · ${plural(
                              c.companies,
                              "account",
                              "accounts",
                            )}`}
                          </span>
                        </span>
                        <span
                          className="bg-muted block h-1.5 w-full overflow-hidden rounded-full"
                          role="presentation"
                        >
                          <span
                            className={cn(
                              "block h-full rounded-full",
                              selected ? "bg-primary" : "bg-primary/70",
                            )}
                            style={{ width: `${barWidthPct(c.signals, max)}%` }}
                          />
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </CollapsibleContent>
      </Card>
    </Collapsible>
  );
}
