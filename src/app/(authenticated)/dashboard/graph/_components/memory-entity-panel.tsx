"use client";

import { useState } from "react";
import { ArrowLeft, ArrowRight, X } from "lucide-react";
import { Button } from "~/components/ui/button";
import dayjs from "~/lib/dayjs";
import {
  formatCount,
  otherEnd,
  relationPhrases,
  type GraphIndex,
  type GraphNode,
} from "./graph-model";
import type { GraphScope } from "./graph-scope";
import { MemoryEntityMentions } from "./memory-entity-mentions";
import { SOURCE_META } from "./memory-sources";

const FIRST_RELATIONS = 12;

// Everything about one entity: what it is, what it links to (and the passage
// HydraDB read it from), and the memories and documents that mention it.
export function MemoryEntityPanel({
  node,
  index,
  dotClassOf,
  bucketLabels,
  scope,
  onPick,
  onClose,
}: {
  node: GraphNode;
  index: GraphIndex;
  dotClassOf: (node: GraphNode) => string;
  bucketLabels: Map<string, string>;
  scope: GraphScope;
  onPick: (id: string) => void;
  onClose: () => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const relations = index.edgesOf.get(node.id) ?? [];
  const shown = showAll ? relations : relations.slice(0, FIRST_RELATIONS);

  return (
    <div className="space-y-6">
      <header className="flex items-start gap-3">
        <span
          className={`mt-2 size-3 shrink-0 rounded-full ${dotClassOf(node)}`}
          aria-hidden="true"
        />
        <div className="min-w-0 flex-1">
          <h2 className="text-foreground text-lg leading-snug font-semibold break-words">
            {node.label}
          </h2>
          <p className="text-muted-foreground text-sm capitalize">
            {node.type}
          </p>
        </div>
        <Button
          variant="ghost"
          size="icon"
          className="size-10 shrink-0 sm:size-8"
          onClick={onClose}
          aria-label="Close entity"
        >
          <X className="size-4" />
        </Button>
      </header>

      <dl className="grid grid-cols-3 gap-2">
        <div className="border-border bg-muted/30 rounded-lg border p-3">
          <dt className="text-muted-foreground text-xs">Links</dt>
          <dd className="text-foreground text-lg font-semibold tabular-nums">
            {formatCount(node.degree)}
          </dd>
        </div>
        <div className="border-border bg-muted/30 rounded-lg border p-3">
          <dt className="text-muted-foreground text-xs">Evidence</dt>
          <dd className="text-foreground text-lg font-semibold tabular-nums">
            {formatCount(node.weight)}
          </dd>
        </div>
        <div className="border-border bg-muted/30 rounded-lg border p-3">
          <dt className="text-muted-foreground text-xs">Last seen</dt>
          <dd className="text-foreground truncate text-sm font-medium">
            {node.lastSeen ? dayjs(node.lastSeen).fromNow() : "—"}
          </dd>
        </div>
      </dl>

      {node.sources.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label="Learned from">
          {node.sources.map((s) => {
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
      )}

      <section className="space-y-2">
        <h3 className="text-muted-foreground text-xs font-medium">
          Links ({formatCount(relations.length)})
        </h3>
        <ul className="divide-border divide-y">
          {shown.map((edge) => {
            const otherId = otherEnd(edge, node.id);
            const other = index.byId.get(otherId);
            if (!other) return null;
            return (
              <li key={edge.id} className="py-2.5">
                <button
                  type="button"
                  onClick={() => onPick(otherId)}
                  className="hover:text-primary flex w-full min-w-0 items-center gap-2 text-left"
                >
                  <span
                    className={`size-2 shrink-0 rounded-full ${dotClassOf(other)}`}
                  />
                  <span className="text-foreground min-w-0 flex-1 truncate text-sm font-medium">
                    {other.label}
                  </span>
                  <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                    ×{edge.weight}
                  </span>
                </button>
                <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 pl-4">
                  {relationPhrases(edge, node.id).map((p) => (
                    <li
                      key={`${p.text}-${p.incoming}`}
                      className="text-muted-foreground inline-flex items-center gap-1 text-xs"
                    >
                      {p.incoming ? (
                        <ArrowLeft className="size-3" aria-label="from it" />
                      ) : (
                        <ArrowRight className="size-3" aria-label="to it" />
                      )}
                      {p.text}
                    </li>
                  ))}
                  {edge.sources.map((kind) => {
                    const { label, icon: Icon } = SOURCE_META[kind];
                    return (
                      <li
                        key={kind}
                        className="text-muted-foreground inline-flex items-center"
                        title={label}
                      >
                        <Icon className="size-3" aria-label={label} />
                      </li>
                    );
                  })}
                </ul>
                {edge.snippet && (
                  <blockquote className="border-border text-muted-foreground mt-1.5 ml-4 border-l-2 pl-2 text-xs leading-relaxed italic">
                    {edge.snippet}
                  </blockquote>
                )}
              </li>
            );
          })}
        </ul>
        {relations.length > FIRST_RELATIONS && (
          <Button
            variant="outline"
            size="sm"
            className="w-full"
            onClick={() => setShowAll((v) => !v)}
          >
            {showAll
              ? "Show fewer"
              : `Show all ${formatCount(relations.length)}`}
          </Button>
        )}
      </section>

      <section className="space-y-2">
        <h3 className="text-muted-foreground text-xs font-medium">
          Mentioned in
        </h3>
        <MemoryEntityMentions
          entity={node.label}
          bucketLabels={bucketLabels}
          scope={scope}
        />
      </section>
    </div>
  );
}
