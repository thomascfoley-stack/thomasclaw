import { formatMs, pieces } from "./lab-format";
import type { ChartPoint } from "./lab-chart-model";

// What hovering a point says: that query's two results, value first.
export function LabChartTooltip({
  graph,
  vector,
  x,
  y,
  flip,
}: {
  graph: ChartPoint | undefined;
  vector: ChartPoint | undefined;
  x: number;
  y: number;
  // Open to the left when the point sits near the right edge.
  flip: boolean;
}) {
  const rows = [
    { label: "Graph", point: graph, keyClass: "bg-chart-2" },
    { label: "Vector only", point: vector, keyClass: "bg-chart-4" },
  ];
  return (
    <div
      role="status"
      className="bg-popover text-popover-foreground border-border pointer-events-none absolute z-10 w-max rounded-lg border px-3 py-2 shadow-md"
      style={{
        left: flip ? undefined : x + 14,
        right: flip ? `calc(100% - ${x - 14}px)` : undefined,
        top: Math.max(0, y - 20),
      }}
    >
      <p className="text-muted-foreground text-xs">One question, both ways</p>
      <ul className="mt-1.5 space-y-1.5">
        {rows.map(
          ({ label, point, keyClass }) =>
            point && (
              <li key={label} className="flex items-start gap-2 text-xs">
                <span className={`mt-1.5 h-0.5 w-3 shrink-0 ${keyClass}`} />
                <span>
                  <span className="text-foreground font-medium tabular-nums">
                    {pieces(point.context)} · {formatMs(point.ms)}
                  </span>
                  <span className="text-muted-foreground block">
                    {label}: {point.passages}{" "}
                    {point.passages === 1 ? "passage" : "passages"}
                    {point.relations > 0
                      ? ` + ${point.relations} relations`
                      : ", no relations"}
                  </span>
                </span>
              </li>
            ),
        )}
      </ul>
    </div>
  );
}
