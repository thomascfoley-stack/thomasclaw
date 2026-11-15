// The numbers behind the room's chart: every comparison becomes two points,
// one per way of searching, placed by how long it took (across, on a log
// scale) and how much context it returned (up). Pure, so the picture is
// exactly what these functions say.
export type ChartMode = "graph" | "vector";

export interface ChartRow {
  id: string;
  graphMs: number;
  vectorMs: number;
  graphPassages: number;
  vectorPassages: number;
  relations: number;
  paths: number;
}

export interface ChartPoint {
  id: string;
  mode: ChartMode;
  ms: number;
  // Passages plus the relations attached to them: what the model is handed.
  context: number;
  passages: number;
  relations: number;
}

export interface ChartModel {
  points: ChartPoint[];
  medians: Record<ChartMode, { ms: number; context: number } | null>;
  // The time axis runs from xMin to xMax on a log scale; context from 0.
  xMin: number;
  xMax: number;
  xTicks: number[];
  yMax: number;
  yTicks: number[];
}

const TIME_TICKS = [
  10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10_000, 20_000, 60_000,
];

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[middle]!
    : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

export function chartPoints(rows: ChartRow[]): ChartPoint[] {
  return rows.flatMap((row): ChartPoint[] => [
    {
      id: row.id,
      mode: "graph",
      ms: Math.max(1, row.graphMs),
      context: row.graphPassages + row.relations,
      passages: row.graphPassages,
      relations: row.relations,
    },
    {
      id: row.id,
      mode: "vector",
      ms: Math.max(1, row.vectorMs),
      context: row.vectorPassages,
      passages: row.vectorPassages,
      relations: 0,
    },
  ]);
}

export function chartModel(rows: ChartRow[]): ChartModel {
  const points = chartPoints(rows);
  const of = (mode: ChartMode) => points.filter((p) => p.mode === mode);
  const medianOf = (mode: ChartMode) => {
    const own = of(mode);
    return own.length === 0
      ? null
      : {
          ms: median(own.map((p) => p.ms)),
          context: median(own.map((p) => p.context)),
        };
  };

  const times = points.map((p) => p.ms);
  const fastest = Math.min(100, ...times);
  const slowest = Math.max(1000, ...times);
  // The axis ends on the ticks just outside the data.
  const xMin = [...TIME_TICKS].reverse().find((t) => t <= fastest) ?? 10;
  const xMax = TIME_TICKS.find((t) => t >= slowest) ?? 60_000;
  const most = Math.max(10, ...points.map((p) => p.context));
  const step = most <= 20 ? 5 : most <= 50 ? 10 : most <= 100 ? 20 : 50;
  const yMax = Math.ceil(most / step) * step;

  return {
    points,
    medians: { graph: medianOf("graph"), vector: medianOf("vector") },
    xMin,
    xMax,
    xTicks: TIME_TICKS.filter((t) => t >= xMin && t <= xMax),
    yMax,
    yTicks: Array.from({ length: yMax / step + 1 }, (_, i) => i * step),
  };
}

// 0 at xMin, 1 at xMax, even steps for even ratios.
export function timePosition(ms: number, xMin: number, xMax: number): number {
  const clamped = Math.min(xMax, Math.max(xMin, ms));
  return Math.log(clamped / xMin) / Math.log(xMax / xMin);
}

// 200 -> "200 ms", 2000 -> "2 s".
export function tickLabel(ms: number): string {
  return ms >= 1000 ? `${ms / 1000} s` : `${ms} ms`;
}
