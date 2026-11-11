// A line diff between an agent's current instructions and a proposed
// version, for the Work panel. Pure (LCS over lines; instructions are at
// most 8,000 characters, so the table stays small).

export type DiffLine =
  | { kind: "same" | "add" | "remove"; text: string }
  | { kind: "gap"; count: number };

export function diffLines(before: string, after: string): DiffLine[] {
  const a = before === "" ? [] : before.split("\n");
  const b = after === "" ? [] : after.split("\n");
  const rows = a.length + 1;
  const cols = b.length + 1;
  const table = new Array<number>(rows * cols).fill(0);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i * cols + j] =
        a[i] === b[j]
          ? (table[(i + 1) * cols + j + 1] ?? 0) + 1
          : Math.max(
              table[(i + 1) * cols + j] ?? 0,
              table[i * cols + j + 1] ?? 0,
            );
    }
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push({ kind: "same", text: a[i] ?? "" });
      i++;
      j++;
    } else if (
      (table[(i + 1) * cols + j] ?? 0) >= (table[i * cols + j + 1] ?? 0)
    ) {
      out.push({ kind: "remove", text: a[i] ?? "" });
      i++;
    } else {
      out.push({ kind: "add", text: b[j] ?? "" });
      j++;
    }
  }
  while (i < a.length) out.push({ kind: "remove", text: a[i++] ?? "" });
  while (j < b.length) out.push({ kind: "add", text: b[j++] ?? "" });
  return out;
}

// Unchanged runs longer than 2 * context lines fold into a gap marker.
export function foldUnchanged(lines: DiffLine[], context = 1): DiffLine[] {
  const changed = lines.map((line) => line.kind === "add" || line.kind === "remove");
  const keep = lines.map((_, index) => {
    for (let k = index - context; k <= index + context; k++) {
      if (changed[k]) return true;
    }
    return false;
  });
  const out: DiffLine[] = [];
  let hidden = 0;
  lines.forEach((line, index) => {
    if (keep[index]) {
      if (hidden > 0) out.push({ kind: "gap", count: hidden });
      hidden = 0;
      out.push(line);
    } else {
      hidden++;
    }
  });
  if (hidden > 0) out.push({ kind: "gap", count: hidden });
  return out;
}
