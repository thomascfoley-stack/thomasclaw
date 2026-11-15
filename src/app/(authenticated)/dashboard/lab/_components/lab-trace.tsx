"use client";

import { useEffect, useMemo, useState } from "react";
import { RotateCcw } from "lucide-react";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import {
  COLUMN_WIDTH,
  QUESTION_ID,
  ROW_HEIGHT,
  traceLayout,
  type TraceStep,
} from "./lab-trace-layout";

type Mode = "graph" | "vector";

const HOP_MS = 420;
const PASSAGE_ROWS = 8;

// The picture of one question: with the graph, it lands on entities and is
// followed hop by hop along their relations; with vector search alone it
// reaches the nearest passages and stops. Drawn column by column so the eye
// follows the query outward.
export function LabTrace({
  paths,
  graphPassages,
  vectorPassages,
}: {
  paths: TraceStep[][];
  graphPassages: number;
  vectorPassages: Array<{ id: string; title: string | null }>;
}) {
  const [mode, setMode] = useState<Mode>("graph");
  const [revealed, setRevealed] = useState(0);
  const [run, setRun] = useState(0);
  const layout = useMemo(() => traceLayout(paths), [paths]);
  const passages = vectorPassages.slice(0, PASSAGE_ROWS);
  const steps = mode === "graph" ? layout.columns : 2;

  // Columns appear one after another; with reduced motion, all at once.
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setRevealed(steps);
      return;
    }
    setRevealed(0);
    let column = 0;
    const timer = window.setInterval(() => {
      column += 1;
      setRevealed(column);
      if (column >= steps) window.clearInterval(timer);
    }, HOP_MS);
    return () => window.clearInterval(timer);
  }, [mode, steps, run, layout]);

  const byId = new Map(layout.nodes.map((node) => [node.id, node]));
  const height =
    mode === "graph"
      ? layout.height
      : Math.max(layout.height, 44 + (passages.length - 1) * ROW_HEIGHT);
  const width =
    mode === "graph" ? layout.width : Math.max(layout.width, 24 * 2 + 350);
  const shown = (column: number) =>
    cn(
      "transition-opacity duration-300",
      column <= revealed ? "opacity-100" : "opacity-0",
    );
  const question = { x: 24, y: height / 2 };
  const passageY = (row: number) =>
    height / 2 - ((passages.length - 1) * ROW_HEIGHT) / 2 + row * ROW_HEIGHT;
  const hops = Math.max(0, layout.columns - 2);

  return (
    <figure className="border-border space-y-3 rounded-lg border p-3 md:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="radiogroup"
          aria-label="Which search to draw"
          className="border-border inline-flex overflow-hidden rounded-lg border"
        >
          {(
            [
              { value: "graph", label: "Graph" },
              { value: "vector", label: "Vector only" },
            ] as const
          ).map(({ value, label }) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={mode === value}
              onClick={() => setMode(value)}
              className={cn(
                "h-11 px-3 text-xs font-medium transition-colors sm:h-8",
                mode === value
                  ? "bg-accent text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="text-muted-foreground h-11 gap-1.5 text-xs sm:h-8"
          onClick={() => setRun((n) => n + 1)}
        >
          <RotateCcw className="size-3.5" />
          Replay
        </Button>
      </div>

      <div className="overflow-x-auto">
        <svg
          role="img"
          aria-label={
            mode === "graph"
              ? `The question reaches ${layout.nodes.length - 1} entities over ${layout.edges.length} links`
              : `The question reaches ${passages.length} passages and follows nothing`
          }
          viewBox={`0 0 ${width} ${height}`}
          width={width}
          height={height}
          className="max-w-none"
        >
          {mode === "graph" &&
            layout.edges.map((edge) => {
              const from = byId.get(edge.from);
              const to = byId.get(edge.to);
              if (!from || !to) return null;
              const bend = Math.max(40, Math.abs(to.x - from.x) / 2);
              const back = to.x <= from.x;
              return (
                <path
                  key={edge.id}
                  d={
                    back
                      ? `M ${from.x} ${from.y} C ${from.x + 70} ${from.y}, ${to.x + 70} ${to.y}, ${to.x} ${to.y}`
                      : `M ${from.x} ${from.y} C ${from.x + bend} ${from.y}, ${to.x - bend} ${to.y}, ${to.x} ${to.y}`
                  }
                  fill="none"
                  strokeWidth={1}
                  className={cn(
                    edge.from === QUESTION_ID
                      ? "stroke-muted-foreground/40"
                      : "stroke-chart-2/70",
                    shown(edge.column),
                  )}
                >
                  {edge.predicate && (
                    <title>{`${edge.from} ${edge.predicate.toLowerCase()} ${edge.to}`}</title>
                  )}
                </path>
              );
            })}

          {mode === "vector" &&
            passages.map((passage, row) => (
              <path
                key={passage.id}
                d={`M ${question.x} ${question.y} C ${question.x + 100} ${question.y}, ${question.x + COLUMN_WIDTH - 100} ${passageY(row)}, ${question.x + COLUMN_WIDTH} ${passageY(row)}`}
                fill="none"
                strokeWidth={1}
                className={cn("stroke-chart-4/70", shown(1))}
              />
            ))}

          <g>
            <circle
              cx={question.x}
              cy={question.y}
              r={5}
              className="fill-foreground"
            />
            <text
              x={question.x}
              y={question.y - 12}
              textAnchor="start"
              className="fill-muted-foreground text-[11px]"
            >
              Question
            </text>
          </g>

          {mode === "graph" &&
            layout.nodes
              .filter((node) => node.id !== QUESTION_ID)
              .map((node) => (
                <g key={node.id} className={shown(node.column)}>
                  <circle
                    cx={node.x}
                    cy={node.y}
                    r={4.5}
                    className="fill-chart-2"
                  />
                  <text
                    x={node.x + 10}
                    y={node.y + 3.5}
                    strokeWidth={4}
                    style={{ paintOrder: "stroke" }}
                    className="fill-foreground stroke-background text-[11px]"
                  >
                    {node.label}
                  </text>
                </g>
              ))}

          {mode === "vector" &&
            passages.map((passage, row) => (
              <g key={passage.id} className={shown(1)}>
                <rect
                  x={question.x + COLUMN_WIDTH - 4}
                  y={passageY(row) - 4}
                  width={8}
                  height={8}
                  rx={2}
                  className="fill-chart-4"
                />
                <text
                  x={question.x + COLUMN_WIDTH + 10}
                  y={passageY(row) + 3.5}
                  strokeWidth={4}
                  style={{ paintOrder: "stroke" }}
                  className="fill-foreground stroke-background text-[11px]"
                >
                  {(passage.title ?? "Passage").slice(0, 28)}
                </text>
              </g>
            ))}
        </svg>
      </div>

      <figcaption className="text-muted-foreground text-xs">
        {mode === "graph"
          ? layout.nodes.length > 1
            ? `The question landed on its entities, then was followed ${hops === 0 ? "to their direct relations" : `${hops} ${hops === 1 ? "hop" : "hops"} further`}: ${layout.nodes.length - 1} entities over ${layout.edges.length} links, feeding ${graphPassages} ${graphPassages === 1 ? "passage" : "passages"}.${layout.hidden > 0 ? ` ${layout.hidden} more entities are not drawn.` : ""}`
            : "The graph followed no relations for this question."
          : `Vector search matched the ${passages.length} nearest ${passages.length === 1 ? "passage" : "passages"} by meaning and stopped there. None of the ${layout.nodes.length - 1} entities or their links were followed.`}
      </figcaption>
    </figure>
  );
}
