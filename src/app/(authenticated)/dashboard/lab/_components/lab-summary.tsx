"use client";

import type { RouterOutputs } from "~/clients/trpc";
import { average, formatCount, formatMs, plural } from "./lab-format";
import { LabOutcomeBar } from "./lab-outcome-bar";

type Summary = RouterOutputs["lab"]["getSummary"];

// The room's running totals: how the comparisons came out, what the graph
// added, and what it cost in time.
export function LabSummary({ summary }: { summary: Summary }) {
  const { total, outcomes, sums, medianMs } = summary;
  const figures = [
    {
      label: "Paths followed per query",
      value: average(sums.paths, total),
      note: `${plural(sums.paths, "path")} in all, none from vector search`,
    },
    {
      label: "Relations per query",
      value: average(sums.relations, total),
      note: `${plural(sums.entities, "entity", "entities")} named along the way`,
    },
    {
      label: "Passages only the graph found",
      value: formatCount(sums.onlyGraph),
      note: `${formatCount(sums.onlyVector)} only vector search found`,
    },
    {
      label: "Median time, graph",
      value: formatMs(medianMs.graph),
      note: `${formatMs(medianMs.vector)} for vector only`,
    },
  ];

  return (
    <section aria-label="Totals" className="space-y-8">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-foreground text-sm font-medium">
          Across {plural(total, "comparison")}
        </h2>
        <p className="text-muted-foreground text-xs">
          {summary.mine === total
            ? "All of them yours."
            : `${formatCount(summary.mine)} of them yours. Other people's queries count here but stay private.`}
        </p>
      </div>

      <LabOutcomeBar
        total={total}
        counts={{
          graph_more: outcomes.graphMore,
          different: outcomes.different,
          same: outcomes.same,
          vector_more: outcomes.vectorMore,
        }}
      />

      <dl className="border-border grid grid-cols-1 gap-x-6 gap-y-5 border-t pt-6 sm:grid-cols-2 lg:grid-cols-4">
        {figures.map((figure) => (
          <div key={figure.label} className="min-w-0">
            <dt className="text-muted-foreground text-xs">{figure.label}</dt>
            <dd className="text-foreground mt-1 text-2xl font-semibold tracking-tight tabular-nums">
              {figure.value}
            </dd>
            <p className="text-muted-foreground mt-1 text-xs">{figure.note}</p>
          </div>
        ))}
      </dl>
    </section>
  );
}
