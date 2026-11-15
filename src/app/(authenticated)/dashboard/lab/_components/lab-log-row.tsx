"use client";

import { Building2 } from "lucide-react";
import dayjs from "~/lib/dayjs";
import type { RouterOutputs } from "~/clients/trpc";
import { LabDiffBar } from "./lab-diff-bar";
import { differenceLabel, formatMs, SURFACE_LABELS } from "./lab-format";

type Row = RouterOutputs["lab"]["list"]["items"][number];

// One logged comparison: the question, where it came from, and how the two
// answers differed.
export function LabLogRow({
  row,
  onOpen,
}: {
  row: Row;
  onOpen: (id: string) => void;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(row.id)}
        className="hover:bg-accent/50 focus-visible:ring-ring flex w-full flex-col gap-2 rounded-md px-3 py-3 text-left transition-colors outline-none focus-visible:ring-1 sm:flex-row sm:items-center sm:gap-6"
      >
        <span className="min-w-0 flex-1">
          <span className="text-foreground block truncate text-sm">
            {row.query}
          </span>
          <span className="text-muted-foreground mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs">
            {row.scope === "company" && (
              <Building2 className="size-3" aria-hidden="true" />
            )}
            {SURFACE_LABELS[row.surface] ?? row.surface}
            {!row.mine && " · a colleague"}
            <span aria-hidden="true">·</span>
            {dayjs(row.createdAt).fromNow()}
          </span>
        </span>
        <span className="text-muted-foreground flex shrink-0 items-center gap-4 text-xs tabular-nums">
          <span className="w-16 sm:text-right">
            {row.paths} {row.paths === 1 ? "path" : "paths"}
          </span>
          <span className="flex items-center gap-2">
            <LabDiffBar
              shared={row.shared}
              onlyGraph={row.onlyGraph}
              onlyVector={row.onlyVector}
            />
            <span className="w-28">{differenceLabel(row)}</span>
          </span>
          <span className="hidden w-28 text-right lg:inline">
            {formatMs(row.graphMs)} / {formatMs(row.vectorMs)}
          </span>
        </span>
      </button>
    </li>
  );
}
