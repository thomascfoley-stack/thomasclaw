"use client";

import { useState } from "react";
import { trpc } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { ErrorDisplay } from "~/components/core/error-display";
import { cn } from "~/lib/utils";
import { OUTCOMES, type LabOutcome } from "./lab-format";
import { LabLogRow } from "./lab-log-row";
import { LabLogSkeleton } from "./lab-log.skeleton";

const KEY = [
  { label: "Passages both returned", className: "bg-muted-foreground/35" },
  { label: "Only the graph", className: "bg-chart-2" },
  { label: "Only vector", className: "bg-chart-4" },
];

// Every comparison the viewer may read, newest first, filterable by how it
// came out. Opening one runs it again.
export function LabLog({ onOpen }: { onOpen: (id: string) => void }) {
  const [outcome, setOutcome] = useState<LabOutcome | null>(null);
  const {
    data,
    isLoading,
    error,
    refetch,
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
  } = trpc.lab.list.useInfiniteQuery(
    { limit: 30, outcome },
    { getNextPageParam: (last) => last.nextCursor },
  );
  const rows = data?.pages.flatMap((page) => page.items) ?? [];
  const filters: Array<{ key: LabOutcome | null; label: string }> = [
    { key: null, label: "All" },
    ...OUTCOMES.map((o) => ({ key: o.key, label: o.short })),
  ];

  return (
    <section aria-label="Log" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-foreground text-sm font-medium">Log</h2>
        <div
          role="radiogroup"
          aria-label="Filter by outcome"
          className="-mx-1 flex max-w-full gap-1 overflow-x-auto px-1 [scrollbar-width:none]"
        >
          {filters.map((filter) => (
            <button
              key={filter.key ?? "all"}
              type="button"
              role="radio"
              aria-checked={outcome === filter.key}
              onClick={() => setOutcome(filter.key)}
              className={cn(
                "h-11 shrink-0 rounded-md px-2.5 text-xs font-medium transition-colors sm:h-7",
                outcome === filter.key
                  ? "bg-accent text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {filter.label}
            </button>
          ))}
        </div>
      </div>

      <ul className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {KEY.map((item) => (
          <li key={item.label} className="flex items-center gap-1.5">
            <span className={`h-1.5 w-3 rounded-full ${item.className}`} />
            {item.label}
          </li>
        ))}
      </ul>

      {error && (
        <ErrorDisplay
          message="Failed to load the log"
          retryText="Try again"
          onRetry={() => void refetch()}
        />
      )}
      {!error && isLoading && <LabLogSkeleton />}
      {!error && !isLoading && rows.length === 0 && (
        <p className="text-muted-foreground border-border rounded-lg border border-dashed px-4 py-10 text-center text-sm">
          {outcome
            ? "No comparison came out this way yet."
            : "Nothing logged yet. Ask a question above, or keep using chat: a share of its recalls is compared here on its own."}
        </p>
      )}
      {rows.length > 0 && (
        <ul className="divide-border -mx-3 divide-y">
          {rows.map((row) => (
            <LabLogRow key={row.id} row={row} onOpen={onOpen} />
          ))}
        </ul>
      )}
      {hasNextPage && (
        <div className="flex justify-center pt-2">
          <Button
            variant="outline"
            className="h-11 sm:h-8"
            disabled={isFetchingNextPage}
            onClick={() => void fetchNextPage()}
          >
            {isFetchingNextPage && <Spinner className="mr-2" />}
            Show more
          </Button>
        </div>
      )}
    </section>
  );
}
