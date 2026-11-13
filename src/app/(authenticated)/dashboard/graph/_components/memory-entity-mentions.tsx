"use client";

import { ExternalLink, SearchX } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { ErrorDisplay } from "~/components/core/error-display";
import { Badge } from "~/components/ui/badge";
import dayjs from "~/lib/dayjs";
import { graphScopeInput, type GraphScope } from "./graph-scope";
import { MemoryEntityMentionsSkeleton } from "./memory-entity-mentions.skeleton";
import { SOURCE_META } from "./memory-sources";

// The memories and documents HydraDB finds for an entity, those that name it
// first. Loaded when the entity is opened; a HydraDB failure is shown.
export function MemoryEntityMentions({
  entity,
  bucketLabels,
  scope,
}: {
  entity: string;
  bucketLabels: Map<string, string>;
  scope: GraphScope;
}) {
  const { data, isLoading, error, refetch } =
    trpc.trustclaw.getMemoryEntity.useQuery(
      { entity, ...graphScopeInput(scope) },
      { staleTime: 5 * 60_000 },
    );

  if (isLoading) return <MemoryEntityMentionsSkeleton />;
  if (error) {
    return (
      <ErrorDisplay
        message={error.message || "Couldn't search HydraDB for this entity"}
        retryText="Try again"
        onRetry={() => void refetch()}
      />
    );
  }
  if (!data || (data.memories.length === 0 && data.documents.length === 0)) {
    return (
      <p className="text-muted-foreground flex items-center gap-2 text-sm">
        <SearchX className="size-4" aria-hidden="true" />
        {scope.kind === "space"
          ? "Nothing shared in this space names it yet."
          : scope.kind === "ultra"
            ? "No Ultra Agent finding names it yet."
            : "Nothing in memory or documents names it yet."}
      </p>
    );
  }

  return (
    <div className="space-y-4">
      {data.memories.length > 0 && (
        <ul className="space-y-2" aria-label="Memories">
          {data.memories.map((m, i) => {
            const { icon: Icon } = SOURCE_META.memory;
            return (
              <li
                key={m.id ?? i}
                className="border-border bg-card rounded-lg border p-3"
              >
                <div className="text-muted-foreground mb-1.5 flex items-center gap-2 text-xs">
                  <Icon className="size-3.5" aria-hidden="true" />
                  <span>Memory</span>
                  <Badge variant="secondary" className="h-5">
                    {bucketLabels.get(m.bucket) ?? m.bucket}
                  </Badge>
                  {!m.mentions && <span>· related</span>}
                  {m.updatedAt && (
                    <span className="ml-auto shrink-0">
                      {dayjs(m.updatedAt).fromNow()}
                    </span>
                  )}
                </div>
                <p className="text-foreground line-clamp-4 text-sm leading-relaxed break-words">
                  {m.content}
                </p>
              </li>
            );
          })}
        </ul>
      )}

      {data.documents.length > 0 && (
        <ul className="space-y-2" aria-label="Documents">
          {data.documents.map((d) => {
            const { label, icon: Icon } = SOURCE_META[d.kind];
            return (
              <li
                key={d.id}
                className="border-border bg-card rounded-lg border p-3"
              >
                <div className="text-muted-foreground mb-1 flex items-center gap-2 text-xs">
                  <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                  <span>{label}</span>
                  {!d.mentions && <span>· related</span>}
                  {d.updatedAt && (
                    <span className="ml-auto shrink-0">
                      {dayjs(d.updatedAt).fromNow()}
                    </span>
                  )}
                </div>
                <p className="text-foreground text-sm font-medium break-words">
                  {d.url ? (
                    <a
                      href={d.url}
                      target="_blank"
                      rel="noreferrer"
                      className="hover:text-primary inline-flex items-start gap-1 underline-offset-4 hover:underline"
                    >
                      {d.title}
                      <ExternalLink
                        className="mt-0.5 size-3.5 shrink-0"
                        aria-hidden="true"
                      />
                    </a>
                  ) : (
                    d.title
                  )}
                </p>
                <p className="text-muted-foreground mt-1 line-clamp-3 text-sm break-words">
                  {d.snippet}
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
