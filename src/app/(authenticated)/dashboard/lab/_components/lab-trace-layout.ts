// Where to draw what a query followed. The question sits on the left; the
// entities it landed on come next; each further column is one more hop along
// a relation. Pure: the same paths always draw the same picture.
export interface TraceStep {
  from: string;
  predicate: string;
  to: string;
}

export interface TraceNode {
  id: string;
  label: string;
  // 0 is the question; 1 the entities it landed on; 2 and up, hops beyond.
  column: number;
  row: number;
  x: number;
  y: number;
}

export interface TraceEdge {
  id: string;
  from: string;
  to: string;
  predicate: string;
  // The column the edge arrives in: it appears with that column.
  column: number;
}

export interface TraceLayout {
  nodes: TraceNode[];
  edges: TraceEdge[];
  columns: number;
  width: number;
  height: number;
  // Entities left out to keep the picture readable.
  hidden: number;
}

export const QUESTION_ID = "__question__";
export const COLUMN_WIDTH = 200;
export const ROW_HEIGHT = 30;
export const MAX_ROWS = 9;
const MARGIN_X = 24;
const MARGIN_Y = 22;
const LABEL_CHARS = 24;

function clip(label: string): string {
  return label.length > LABEL_CHARS
    ? `${label.slice(0, LABEL_CHARS - 1)}…`
    : label;
}

export function traceLayout(paths: TraceStep[][]): TraceLayout {
  const column = new Map<string, number>();
  const order: string[] = [];
  const see = (id: string, at: number) => {
    const current = column.get(id);
    if (current === undefined) order.push(id);
    if (current === undefined || at < current) column.set(id, at);
  };
  for (const path of paths) {
    const first = path[0];
    if (first) see(first.from, 1);
  }
  // A few passes settle every entity at its shortest distance from the
  // question, whatever order the paths came in.
  for (let pass = 0; pass < 4; pass++) {
    for (const path of paths) {
      for (const step of path) {
        if (!column.has(step.from)) see(step.from, 1);
        see(step.to, (column.get(step.from) ?? 1) + 1);
      }
    }
  }

  const byColumn = new Map<number, string[]>();
  for (const id of order) {
    const at = column.get(id) ?? 1;
    byColumn.set(at, [...(byColumn.get(at) ?? []), id]);
  }
  const columns = Math.max(1, ...byColumn.keys()) + 1;
  const kept = new Set<string>();
  let hidden = 0;
  let tallest = 1;
  for (const ids of byColumn.values()) {
    ids.slice(0, MAX_ROWS).forEach((id) => kept.add(id));
    hidden += Math.max(0, ids.length - MAX_ROWS);
    tallest = Math.max(tallest, Math.min(ids.length, MAX_ROWS));
  }
  const height = MARGIN_Y * 2 + (tallest - 1) * ROW_HEIGHT;
  const width = MARGIN_X * 2 + (columns - 1) * COLUMN_WIDTH + 150;

  const nodes: TraceNode[] = [
    {
      id: QUESTION_ID,
      label: "Question",
      column: 0,
      row: 0,
      x: MARGIN_X,
      y: height / 2,
    },
  ];
  for (const [at, ids] of byColumn) {
    const shown = ids.slice(0, MAX_ROWS);
    const top = height / 2 - ((shown.length - 1) * ROW_HEIGHT) / 2;
    shown.forEach((id, row) => {
      nodes.push({
        id,
        label: clip(id),
        column: at,
        row,
        x: MARGIN_X + at * COLUMN_WIDTH,
        y: top + row * ROW_HEIGHT,
      });
    });
  }

  const edges: TraceEdge[] = [];
  const seen = new Set<string>();
  const link = (from: string, to: string, predicate: string) => {
    const id = `${from}>${to}`;
    if (seen.has(id) || from === to) return;
    if (from !== QUESTION_ID && !kept.has(from)) return;
    if (!kept.has(to)) return;
    seen.add(id);
    edges.push({ id, from, to, predicate, column: column.get(to) ?? 1 });
  };
  for (const id of byColumn.get(1) ?? []) link(QUESTION_ID, id, "");
  for (const path of paths) {
    for (const step of path) link(step.from, step.to, step.predicate);
  }

  return { nodes, edges, columns, width, height, hidden };
}
