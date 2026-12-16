"use client";

import { Sparkles } from "lucide-react";
import type { MemorySourceKind } from "~/server/api/routers/trustclaw/getHydraGraph.schema";
import { formatCount, type GraphNode } from "./graph-model";
import { SOURCE_META } from "./memory-sources";

// The panel before anything is selected: what the graph holds, where it came
// from, and what is most connected as a list (also the way in for keyboard and
// screen-reader users).
export function MemoryGraphOverview({
  topNodes,
  stats,
  sources,
  newestOnly,
  dotClassOf,
  onPick,
}: {
  topNodes: GraphNode[];
  stats: Array<{ label: string; value: number }>;
  sources: Array<{ kind: MemorySourceKind; count: number }>;
  // How much is saved, when the graph has only the newest of it.
  newestOnly: number | null;
  dotClassOf: (node: GraphNode) => string;
  onPick: (id: string) => void;
}) {
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-3 gap-2">
        {stats.map((s) => (
          <div
            key={s.label}
            className="border-border bg-muted/30 rounded-lg border p-3"
          >
            <p className="text-foreground text-lg font-semibold tabular-nums">
              {formatCount(s.value)}
            </p>
            <p className="text-muted-foreground text-xs">{s.label}</p>
          </div>
        ))}
      </div>

      {sources.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-muted-foreground text-xs font-medium">
            {newestOnly === null
              ? "Learned from"
              : `In this graph: the newest ${formatCount(sources.reduce((sum, s) => sum + s.count, 0))} of ${formatCount(newestOnly)} saved`}
          </h2>
          <ul className="flex flex-wrap gap-1.5">
            {sources.map((s) => {
              const { label, icon: Icon } = SOURCE_META[s.kind];
              return (
                <li
                  key={s.kind}
                  className="border-border text-foreground inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs"
                >
                  <Icon
                    className="text-muted-foreground size-3.5"
                    aria-hidden="true"
                  />
                  {label}
                  <span className="text-muted-foreground tabular-nums">
                    {s.count}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section className="space-y-2">
        <h2 className="text-muted-foreground text-xs font-medium">
          Most connected
        </h2>
        <ol className="space-y-0.5">
          {topNodes.map((node, i) => (
            <li key={node.id}>
              <button
                type="button"
                onClick={() => onPick(node.id)}
                className="hover:bg-accent hover:text-accent-foreground flex min-h-11 w-full items-center gap-3 rounded-md px-2 py-1.5 text-left text-sm"
              >
                <span className="text-muted-foreground w-5 shrink-0 text-right text-xs tabular-nums">
                  {i + 1}
                </span>
                <span
                  className={`size-2.5 shrink-0 rounded-full ${dotClassOf(node)}`}
                />
                <span className="min-w-0 flex-1 truncate">{node.label}</span>
                <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                  {node.degree} {node.degree === 1 ? "link" : "links"}
                </span>
              </button>
            </li>
          ))}
        </ol>
      </section>

      <p className="text-muted-foreground flex gap-2 text-xs">
        <Sparkles className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
        Open a dot to see what links to it and where it was mentioned.
      </p>
    </div>
  );
}
