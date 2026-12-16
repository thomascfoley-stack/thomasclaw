"use client";

import { SlidersHorizontal } from "lucide-react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/ui/popover";
import type { MemorySourceKind } from "~/server/api/routers/trustclaw/getHydraGraph.schema";
import { SOURCE_META } from "./memory-sources";

export const LIMIT_OPTIONS: Array<{ label: string; value: number | null }> = [
  { label: "Top 75", value: 75 },
  { label: "Top 150", value: 150 },
  { label: "Top 300", value: 300 },
  { label: "Top 600", value: 600 },
  { label: "All", value: null },
];

function toggle<T>(
  current: ReadonlySet<T> | null,
  all: T[],
  value: T,
): Set<T> | null {
  const next = new Set(current ?? all);
  if (next.has(value)) next.delete(value);
  else next.add(value);
  return next.size === all.length ? null : next;
}

// Narrow the graph by entity kind and by where the evidence came from, and
// choose how many of the strongest entities to draw.
export function MemoryGraphFilters({
  types,
  sources,
  typeFilter,
  sourceFilter,
  limit,
  dotClassOf,
  onTypes,
  onSources,
  onLimit,
}: {
  types: Array<{ type: string; count: number }>;
  sources: Array<{ kind: MemorySourceKind; count: number }>;
  typeFilter: ReadonlySet<string> | null;
  sourceFilter: ReadonlySet<MemorySourceKind> | null;
  limit: number | null;
  dotClassOf: (type: string) => string;
  onTypes: (next: Set<string> | null) => void;
  onSources: (next: Set<MemorySourceKind> | null) => void;
  onLimit: (next: number | null) => void;
}) {
  const active = Number(typeFilter !== null) + Number(sourceFilter !== null);
  const allTypes = types.map((t) => t.type);
  const allSources = sources.map((s) => s.kind);

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          className="bg-background/90 h-10 shadow-sm backdrop-blur sm:h-9"
        >
          <SlidersHorizontal className="size-4" />
          Filters
          {active > 0 && (
            <Badge className="ml-0.5 h-5 min-w-5 px-1.5">{active}</Badge>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-[min(24rem,calc(100vw-2rem))] space-y-4"
      >
        <section className="space-y-2">
          <h3 className="text-foreground text-sm font-medium">Show</h3>
          <div className="flex flex-wrap gap-1.5">
            {LIMIT_OPTIONS.map((option) => (
              <Button
                key={option.label}
                size="sm"
                variant={limit === option.value ? "secondary" : "ghost"}
                aria-pressed={limit === option.value}
                onClick={() => onLimit(option.value)}
              >
                {option.label}
              </Button>
            ))}
          </div>
          <p className="text-muted-foreground text-xs">
            The most connected ones. Selecting one always brings in its
            neighbours.
          </p>
        </section>

        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-foreground text-sm font-medium">Kinds</h3>
            {typeFilter && (
              <Button
                variant="link"
                size="sm"
                className="h-auto p-0"
                onClick={() => onTypes(null)}
              >
                All
              </Button>
            )}
          </div>
          <div className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto">
            {types.map((t) => {
              const on = !typeFilter || typeFilter.has(t.type);
              return (
                <Button
                  key={t.type}
                  size="sm"
                  variant={on ? "secondary" : "ghost"}
                  className={on ? "" : "text-muted-foreground"}
                  aria-pressed={on}
                  onClick={() => onTypes(toggle(typeFilter, allTypes, t.type))}
                >
                  <span
                    className={`size-2 rounded-full ${dotClassOf(t.type)} ${on ? "" : "opacity-40"}`}
                  />
                  <span className="capitalize">{t.type}</span>
                  <span className="text-muted-foreground text-xs tabular-nums">
                    {t.count}
                  </span>
                </Button>
              );
            })}
          </div>
        </section>

        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-foreground text-sm font-medium">
              Sources in this graph
            </h3>
            {sourceFilter && (
              <Button
                variant="link"
                size="sm"
                className="h-auto p-0"
                onClick={() => onSources(null)}
              >
                All
              </Button>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {sources.map((s) => {
              const on = !sourceFilter || sourceFilter.has(s.kind);
              const { label, icon: Icon } = SOURCE_META[s.kind];
              return (
                <Button
                  key={s.kind}
                  size="sm"
                  variant={on ? "secondary" : "ghost"}
                  className={on ? "" : "text-muted-foreground"}
                  aria-pressed={on}
                  onClick={() =>
                    onSources(toggle(sourceFilter, allSources, s.kind))
                  }
                >
                  <Icon className="size-3.5" />
                  {label}
                  <span className="text-muted-foreground text-xs tabular-nums">
                    {s.count}
                  </span>
                </Button>
              );
            })}
          </div>
        </section>
      </PopoverContent>
    </Popover>
  );
}
