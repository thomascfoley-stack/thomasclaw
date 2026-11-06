import type { GraphPalette } from "./use-graph-palette";

// The five most common entity types get the theme's chart colours; the rest
// share a muted one. Dots in the UI use the matching Tailwind classes.
export const TYPE_DOT_CLASSES = [
  "bg-chart-1",
  "bg-chart-2",
  "bg-chart-3",
  "bg-chart-4",
  "bg-chart-5",
] as const;
export const OTHER_DOT_CLASS = "bg-muted-foreground";

export function typeColorIndex(
  types: Array<{ type: string }>,
): Map<string, number> {
  return new Map(
    types
      .filter((t) => t.type !== "other")
      .slice(0, TYPE_DOT_CLASSES.length)
      .map((t, i) => [t.type, i]),
  );
}

export function typeDotClass(index: Map<string, number>, type: string): string {
  const i = index.get(type);
  return i === undefined ? OTHER_DOT_CLASS : TYPE_DOT_CLASSES[i]!;
}

export function typeHex(
  index: Map<string, number>,
  palette: GraphPalette,
  type: string,
): string {
  const i = index.get(type);
  return i === undefined ? palette.mutedForeground : palette.categorical[i]!;
}
