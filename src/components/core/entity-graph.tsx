"use client";

import { useMemo, useState } from "react";
import { Badge } from "~/components/ui/badge";
import type { GetHydraGraphOutput } from "~/server/api/routers/trustclaw/getHydraGraph.schema";
import { layoutGraph } from "./entity-graph.layout";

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

// HydraDB's extracted entity graph as a tappable picture. Shared by the
// personal memory graph (Settings) and a space's graph (Bot Office).
export function EntityGraph({
  data,
}: {
  data: Pick<
    GetHydraGraphOutput,
    "nodes" | "edges" | "totalEntities" | "truncated"
  >;
}) {
  const [selected, setSelected] = useState<string | null>(null);

  const positions = useMemo(
    () =>
      layoutGraph(data.nodes, data.edges, {
        width: VIEW_WIDTH,
        height: VIEW_HEIGHT,
        padding: PADDING,
      }),
    [data.nodes, data.edges],
  );

  const maxDegree = useMemo(
    () => Math.max(1, ...data.nodes.map((n) => n.degree)),
    [data.nodes],
  );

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
