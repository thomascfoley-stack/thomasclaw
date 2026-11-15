"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { RouterOutputs } from "~/clients/trpc";
import { cn } from "~/lib/utils";
import {
  chartModel,
  tickLabel,
  timePosition,
  type ChartMode,
  type ChartPoint,
} from "./lab-chart-model";
import { LabChartTooltip } from "./lab-chart-tooltip";
import { formatMs, pieces } from "./lab-format";

type Rows = RouterOutputs["lab"]["getChart"]["rows"];

const MARGIN = { top: 16, right: 20, bottom: 44, left: 48 };
const HIT_RADIUS = 24;
const SERIES: Record<ChartMode, { label: string; fill: string; key: string }> =
  {
    graph: { label: "HydraDB graph", fill: "fill-chart-2", key: "bg-chart-2" },
    vector: { label: "Vector only", fill: "fill-chart-4", key: "bg-chart-4" },
  };

// Every comparison on two axes, the way model benchmarks are drawn: how long
// each way of searching took (across) against how much context it handed
// back (up). Small marks are single questions; the large labelled ones are
// each side's median. Circles are the graph, squares vector search, so the
// two never rest on colour alone.
export function LabChart({ rows }: { rows: Rows }) {
  const frameRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [hovered, setHovered] = useState<{
    id: string;
    x: number;
    y: number;
  } | null>(null);
  const model = useMemo(() => chartModel(rows), [rows]);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const observer = new ResizeObserver(() => setWidth(frame.clientWidth));
    observer.observe(frame);
    setWidth(frame.clientWidth);
    return () => observer.disconnect();
  }, []);

  const height = Math.round(Math.min(400, Math.max(280, width * 0.46)));
  const plotWidth = Math.max(0, width - MARGIN.left - MARGIN.right);
  const plotHeight = height - MARGIN.top - MARGIN.bottom;
  const xOf = (ms: number) =>
    MARGIN.left + timePosition(ms, model.xMin, model.xMax) * plotWidth;
  const yOf = (context: number) =>
    MARGIN.top + plotHeight - (context / model.yMax) * plotHeight;
  const narrow = width < 520;
  const xTicks = narrow
    ? model.xTicks.filter((_, i) => i % 2 === 0)
    : model.xTicks;

  const pair = (id: string) => ({
    graph: model.points.find((p) => p.id === id && p.mode === "graph"),
    vector: model.points.find((p) => p.id === id && p.mode === "vector"),
  });
  const active = hovered ? pair(hovered.id) : null;

  // The pointer only has to be nearest a point, not on it.
  const onMove = (event: React.PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const px = event.clientX - box.left;
    const py = event.clientY - box.top;
    let best: { point: ChartPoint; distance: number } | null = null;
    for (const point of model.points) {
      const distance = Math.hypot(xOf(point.ms) - px, yOf(point.context) - py);
      if (distance <= HIT_RADIUS && (!best || distance < best.distance)) {
        best = { point, distance };
      }
    }
    setHovered(
      best
        ? {
            id: best.point.id,
            x: xOf(best.point.ms),
            y: yOf(best.point.context),
          }
        : null,
    );
  };

  const mark = (
    point: { mode: ChartMode; ms: number; context: number },
    size: number,
    className?: string,
  ) => {
    const cx = xOf(point.ms);
    const cy = yOf(point.context);
    const shared = cn(SERIES[point.mode].fill, "stroke-background", className);
    return point.mode === "graph" ? (
      <circle cx={cx} cy={cy} r={size} strokeWidth={2} className={shared} />
    ) : (
      <rect
        x={cx - size}
        y={cy - size}
        width={size * 2}
        height={size * 2}
        rx={1.5}
        strokeWidth={2}
        className={shared}
      />
    );
  };

  const medians = (["graph", "vector"] as const)
    .map((mode) => ({ mode, median: model.medians[mode] }))
    .filter(
      (
        entry,
      ): entry is {
        mode: ChartMode;
        median: { ms: number; context: number };
      } => entry.median !== null,
    );

  return (
    <figure className="space-y-4">
      <ul className="text-muted-foreground flex flex-wrap gap-x-5 gap-y-1 text-xs">
        {(["graph", "vector"] as const).map((mode) => (
          <li key={mode} className="flex items-center gap-2">
            <span
              className={cn(
                "size-2.5",
                SERIES[mode].key,
                mode === "graph" ? "rounded-full" : "rounded-[2px]",
              )}
            />
            {SERIES[mode].label}
          </li>
        ))}
        <li>Large marks are each side&apos;s median</li>
      </ul>

      <div ref={frameRef} className="relative w-full">
        {width > 0 && (
          <svg
            role="img"
            aria-label="Time to answer against context returned, for graph retrieval and vector-only search. The table below has the same numbers."
            width={width}
            height={height}
            onPointerMove={onMove}
            onPointerLeave={() => setHovered(null)}
            className="block touch-pan-y"
          >
            {model.yTicks.map((tick) => (
              <g key={`y${tick}`}>
                <line
                  x1={MARGIN.left}
                  x2={width - MARGIN.right}
                  y1={yOf(tick)}
                  y2={yOf(tick)}
                  strokeWidth={1}
                  className="stroke-border"
                />
                <text
                  x={MARGIN.left - 8}
                  y={yOf(tick) + 3.5}
                  textAnchor="end"
                  className="fill-muted-foreground text-[11px] tabular-nums"
                >
                  {tick}
                </text>
              </g>
            ))}
            {xTicks.map((tick) => (
              <text
                key={`x${tick}`}
                x={xOf(tick)}
                y={height - MARGIN.bottom + 16}
                textAnchor="middle"
                className="fill-muted-foreground text-[11px] tabular-nums"
              >
                {tickLabel(tick)}
              </text>
            ))}
            <text
              x={MARGIN.left + plotWidth / 2}
              y={height - 6}
              textAnchor="middle"
              className="fill-muted-foreground text-[11px]"
            >
              Time to answer (log scale)
            </text>
            <text
              transform={`translate(12 ${MARGIN.top + plotHeight / 2}) rotate(-90)`}
              textAnchor="middle"
              className="fill-muted-foreground text-[11px]"
            >
              Context returned
            </text>

            {active?.graph && active.vector && (
              <line
                x1={xOf(active.graph.ms)}
                y1={yOf(active.graph.context)}
                x2={xOf(active.vector.ms)}
                y2={yOf(active.vector.context)}
                strokeWidth={1}
                className="stroke-muted-foreground"
              />
            )}

            {model.points.map((point) => (
              <g
                key={`${point.id}:${point.mode}`}
                className={cn(
                  "transition-opacity",
                  hovered && hovered.id !== point.id
                    ? "opacity-25"
                    : "opacity-70",
                  hovered?.id === point.id && "opacity-100",
                )}
              >
                {mark(point, 4)}
              </g>
            ))}

            {medians.map(({ mode, median }) => {
              const cx = xOf(median.ms);
              const cy = yOf(median.context);
              const left = cx > MARGIN.left + plotWidth * 0.62;
              return (
                <g
                  key={mode}
                  tabIndex={0}
                  role="img"
                  aria-label={`${SERIES[mode].label}, median: ${pieces(median.context)} of context in ${formatMs(median.ms)}`}
                  className={cn(
                    "transition-opacity outline-none",
                    hovered && "opacity-40",
                  )}
                >
                  {mark({ mode, ...median }, 7)}
                  <text
                    x={left ? cx - 13 : cx + 13}
                    y={cy - 3}
                    textAnchor={left ? "end" : "start"}
                    strokeWidth={4}
                    style={{ paintOrder: "stroke" }}
                    className="fill-foreground stroke-background text-xs font-medium"
                  >
                    {SERIES[mode].label}
                  </text>
                  <text
                    x={left ? cx - 13 : cx + 13}
                    y={cy + 11}
                    textAnchor={left ? "end" : "start"}
                    strokeWidth={4}
                    style={{ paintOrder: "stroke" }}
                    className="fill-muted-foreground stroke-background text-[11px] tabular-nums"
                  >
                    {pieces(median.context)} · {formatMs(median.ms)}
                  </text>
                </g>
              );
            })}
          </svg>
        )}
        {hovered && active && (
          <LabChartTooltip
            graph={active.graph}
            vector={active.vector}
            x={hovered.x}
            y={hovered.y}
            flip={hovered.x > width * 0.6}
          />
        )}
      </div>

      <table className="text-muted-foreground w-full text-left text-xs">
        <caption className="sr-only">
          Median time and context for each way of searching
        </caption>
        <thead>
          <tr className="border-border border-b">
            <th scope="col" className="py-2 font-normal">
              Median of {rows.length}{" "}
              {rows.length === 1 ? "question" : "questions"}
            </th>
            <th scope="col" className="py-2 text-right font-normal">
              Time
            </th>
            <th scope="col" className="py-2 text-right font-normal">
              Context
            </th>
          </tr>
        </thead>
        <tbody>
          {medians.map(({ mode, median }) => (
            <tr key={mode} className="border-border border-b last:border-b-0">
              <th
                scope="row"
                className="text-foreground flex items-center gap-2 py-2 font-normal"
              >
                <span
                  className={cn(
                    "size-2",
                    SERIES[mode].key,
                    mode === "graph" ? "rounded-full" : "rounded-[2px]",
                  )}
                />
                {SERIES[mode].label}
              </th>
              <td className="text-foreground py-2 text-right tabular-nums">
                {formatMs(median.ms)}
              </td>
              <td className="text-foreground py-2 text-right tabular-nums">
                {pieces(median.context)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <figcaption className="text-muted-foreground text-xs">
        Context is what the model is handed: the passages, plus the relations
        attached to them. Vector search returns passages only. More context is
        not a verdict on which answer is better; nothing here judges that yet.
      </figcaption>
    </figure>
  );
}
