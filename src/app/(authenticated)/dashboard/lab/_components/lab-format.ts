// Small formatters and the wording for the Lab. Pure, and the one place the
// room's labels live.
export type LabOutcome = "graph_more" | "vector_more" | "different" | "same";

export const OUTCOMES: Array<{
  key: LabOutcome;
  label: string;
  // The filter's name for it.
  short: string;
  detail: string;
  barClass: string;
}> = [
  {
    key: "graph_more",
    label: "Graph found more",
    short: "Graph",
    detail: "The graph returned passages vector search missed.",
    barClass: "bg-chart-2",
  },
  {
    key: "different",
    label: "Each found something",
    short: "Each found something",
    detail: "Both returned passages the other missed.",
    barClass: "bg-chart-3",
  },
  {
    key: "same",
    label: "Same passages",
    short: "Same passages",
    detail: "Both returned the same passages; the graph adds its paths.",
    barClass: "bg-muted-foreground/40",
  },
  {
    key: "vector_more",
    label: "Vector found more",
    short: "Vector",
    detail: "Vector search returned passages the graph did not.",
    barClass: "bg-chart-4",
  },
];

export function outcomeOf(row: {
  onlyGraph: number;
  onlyVector: number;
}): LabOutcome {
  if (row.onlyGraph > 0 && row.onlyVector > 0) return "different";
  if (row.onlyGraph > 0) return "graph_more";
  if (row.onlyVector > 0) return "vector_more";
  return "same";
}

// 1431 -> "1.4 s", 240 -> "240 ms".
export function formatMs(ms: number): string {
  if (ms >= 1000) return `${(ms / 1000).toFixed(1)} s`;
  return `${Math.round(ms)} ms`;
}

// 12345 -> "12,345", the same on server and client (no locale).
export function formatCount(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

// A share as a whole percent; 0 of 0 is 0.
export function percent(part: number, whole: number): number {
  return whole === 0 ? 0 : Math.round((part / whole) * 100);
}

// 4.2 -> "4.2", 4 -> "4", 0 of 0 -> "0".
export function average(sum: number, count: number): string {
  if (count === 0) return "0";
  const value = sum / count;
  return value >= 10 || Number.isInteger(value)
    ? String(Math.round(value))
    : value.toFixed(1);
}

// How one comparison's passages differed, in a few words.
export function differenceLabel(row: {
  onlyGraph: number;
  onlyVector: number;
}): string {
  const parts = [
    row.onlyGraph > 0 ? `+${row.onlyGraph} graph` : null,
    row.onlyVector > 0 ? `+${row.onlyVector} vector` : null,
  ].filter((part): part is string => part !== null);
  return parts.length > 0 ? parts.join(", ") : "Same passages";
}

export const SURFACE_LABELS: Record<string, string> = {
  manual: "Asked here",
  chat_recall: "Chat",
  company_recall: "Chat, company brain",
};

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${formatCount(n)} ${n === 1 ? one : many}`;
}

// 1 -> "1 piece", 9.5 -> "9.5 pieces": context counted in passages and
// relations together.
export function pieces(n: number): string {
  return `${n} ${n === 1 ? "piece" : "pieces"}`;
}
