"use client";

import { useMemo, useState } from "react";
import { Network, TriangleAlert } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { Badge } from "~/components/ui/badge";
import { EmptyState } from "~/components/core/empty-state";
import { ErrorDisplay } from "~/components/core/error-display";
import { MemoryGraphSkeleton } from "./memory-graph.skeleton";
import { layoutGraph } from "./memory-graph.layout";

// The SVG is laid out in this fixed coordinate space and scaled to the
// container by the viewBox, so one layout serves every screen width.
const VIEW_WIDTH = 800;
const VIEW_HEIGHT = 460;
const PADDING = 44;

const NODE_PALETTE = [
  "fill-chart-1",
  "fill-chart-2",
  "fill-chart-3",
  "fill-chart-4",
  "fill-chart-5",
] as const;

export function MemoryGraph() {
  const [selected, setSelected] = useState<string | null>(null);

  const { data, isLoading, error, refetch } =
    trpc.trustclaw.getHydraGraph.useQuery(
      { limit: 200 },
      { refetchOnMount: "always" },
    );

  const positions = useMemo(
    () =>
      layoutGraph(data?.nodes ?? [], data?.edges ?? [], {
        width: VIEW_WIDTH,
        height: VIEW_HEIGHT,
        padding: PADDING,
      }),
    [data?.nodes, data?.edges],
  );

  const maxDegree = useMemo(
    () => Math.max(1, ...(data?.nodes ?? []).map((n) => n.degree)),
    [data?.nodes],
  );

  if (error) {
    return (
      <ErrorDisplay
        message="Failed to load the memory graph"
        retryText="Try again"
        onRetry={() => void refetch()}
      />
    );
  }

  if (isLoading || !data) return <MemoryGraphSkeleton />;

  // No HydraDB on this deploy - say so plainly rather than showing an empty
  // canvas that looks like "you have no memories".
  if (data.status === "disabled") {
    return (
      <EmptyState
        icon={Network}
        title="Context graph is off"
        description="Set HYDRADB_API_KEY and HYDRADB_DATABASE to turn on the HydraDB context layer."
      />
    );
  }

  // Configured but unreachable. This is the case the agent's own code hides
  // on purpose (recall fails silently), so it is worth being loud about here.
  if (data.status === "error") {
    return (
      <div
        role="alert"
        className="border-destructive/40 bg-destructive/5 flex items-start gap-2 rounded-lg border p-3"
      >
        <TriangleAlert
          className="text-destructive mt-0.5 size-4 shrink-0"
          aria-hidden="true"
        />
        <div className="min-w-0 space-y-1">
          <p className="text-foreground text-sm font-medium">
            HydraDB is configured but not answering
          </p>
          <p className="text-muted-foreground text-sm break-words">
            {data.message}
          </p>
          <p className="text-muted-foreground text-xs">
            Memory still works - it falls back to the local vector store - but
            nothing is reaching the context layer.
          </p>
        </div>
      </div>
    );
  }

  if (data.nodes.length === 0) {
    return (
      <EmptyState
        icon={Network}
        title="No connections yet"
        description="HydraDB is connected. Once your agent remembers related things, or you add knowledge sources below, they'll appear here as a graph."
      />
    );
  }

  const selectedEdges = selected
    ? data.edges.filter((e) => e.source === selected || e.target === selected)
    : [];

  return (
    <div className="space-y-3">
      <div className="border-border bg-muted/20 overflow-hidden rounded-lg border">
        <svg
          viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
          className="h-auto w-full"
          role="img"
          aria-label={`Context graph: ${data.nodes.length} entities connected by ${data.edges.length} relationships`}
        >
          <g>
            {data.edges.map((edge) => {
              const a = positions.get(edge.source);
              const b = positions.get(edge.target);
              if (!a || !b) return null;
              const active =
                selected === edge.source || selected === edge.target;
              return (
                <line
                  key={`${edge.source}-${edge.predicate}-${edge.target}`}
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                  className={active ? "stroke-primary" : "stroke-border"}
                  strokeWidth={active ? 2 : 1}
                  strokeOpacity={selected && !active ? 0.25 : 0.9}
                />
              );
            })}
          </g>

          <g>
            {data.nodes.map((node, i) => {
              const point = positions.get(node.id);
              if (!point) return null;
              const radius = 5 + (node.degree / maxDegree) * 9;
              const active = selected === node.id;
              const dimmed = Boolean(selected) && !active;
              const label =
                node.label.length > 22
                  ? `${node.label.slice(0, 21)}…`
                  : node.label;

              return (
                <g
                  key={node.id}
                  className="cursor-pointer"
                  opacity={dimmed ? 0.35 : 1}
                  onClick={() => setSelected(active ? null : node.id)}
                >
                  {/* Invisible, finger-sized hit area - the visible dot is far
                      below a 44px touch target on a phone. */}
                  <circle cx={point.x} cy={point.y} r={22} fill="transparent" />
                  <circle
                    cx={point.x}
                    cy={point.y}
                    r={radius}
                    className={`${NODE_PALETTE[i % NODE_PALETTE.length]} ${
                      active ? "stroke-foreground" : "stroke-none"
                    }`}
                    strokeWidth={2}
                  />
                  <text
                    x={point.x}
                    y={point.y - radius - 5}
                    textAnchor="middle"
                    className="fill-muted-foreground pointer-events-none text-[11px]"
                  >
                    {label}
                  </text>
                </g>
              );
            })}
          </g>
        </svg>
      </div>

      <p className="text-muted-foreground text-xs">
        {data.totalEntities > data.nodes.length
          ? `Showing the ${data.nodes.length} most-connected of ${data.totalEntities} entities`
          : `${data.nodes.length} ${data.nodes.length === 1 ? "entity" : "entities"}`}
        {" · "}
        {data.edges.length}{" "}
        {data.edges.length === 1 ? "relationship" : "relationships"}
        {data.truncated && " · HydraDB capped the result"}
        {" · tap a node for detail"}
      </p>

      {selected && (
        <div className="border-border bg-card space-y-2 rounded-md border p-3">
          <div className="flex items-center gap-2">
            <Badge variant="secondary">{selected}</Badge>
            <span className="text-muted-foreground text-xs">
              {selectedEdges.length}{" "}
              {selectedEdges.length === 1 ? "relationship" : "relationships"}
            </span>
          </div>
          <ul className="space-y-1">
            {selectedEdges.map((edge) => (
              <li
                key={`${edge.source}-${edge.predicate}-${edge.target}`}
                className="text-foreground text-sm break-words"
              >
                <span className="text-muted-foreground">{edge.source}</span>{" "}
                {edge.predicate.replace(/_/g, " ")}{" "}
                <span className="text-muted-foreground">{edge.target}</span>
                {edge.confidence !== undefined && (
                  <span className="text-muted-foreground text-xs">
                    {" "}
                    ({Math.round(edge.confidence * 100)}%)
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
