"use client";

import { Checkbox } from "~/components/ui/checkbox";
import { Label } from "~/components/ui/label";

export type MarkCandidate = {
  companyId: string;
  name: string;
  detail: string | null;
  disabled?: boolean;
};

// Checkbox list of accounts to mark, with select all / none.
export function MarkCandidateList({
  candidates,
  selected,
  onChange,
  idPrefix,
}: {
  candidates: readonly MarkCandidate[];
  selected: ReadonlySet<string>;
  onChange: (next: Set<string>) => void;
  idPrefix: string;
}) {
  const selectable = candidates.filter((c) => !c.disabled);
  const allOn =
    selectable.length > 0 && selectable.every((c) => selected.has(c.companyId));
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="text-muted-foreground">
          {`${selected.size} of ${selectable.length} selected`}
        </span>
        <button
          type="button"
          className="text-primary min-h-9 underline-offset-4 hover:underline"
          onClick={() =>
            onChange(
              allOn ? new Set() : new Set(selectable.map((c) => c.companyId)),
            )
          }
        >
          {allOn ? "Select none" : "Select all"}
        </button>
      </div>
      <ul className="divide-border max-h-72 divide-y overflow-y-auto rounded-md border">
        {candidates.map((c) => {
          const id = `${idPrefix}-${c.companyId}`;
          return (
            <li key={c.companyId} className="flex items-center gap-3 px-3">
              <Checkbox
                id={id}
                checked={selected.has(c.companyId)}
                disabled={c.disabled}
                onCheckedChange={(v) => {
                  const next = new Set(selected);
                  if (v === true) next.add(c.companyId);
                  else next.delete(c.companyId);
                  onChange(next);
                }}
              />
              <Label
                htmlFor={id}
                className="flex min-h-11 min-w-0 flex-1 cursor-pointer flex-col items-start justify-center gap-0.5 py-2 font-normal"
              >
                <span className="w-full truncate text-sm">{c.name}</span>
                {c.detail && (
                  <span className="text-muted-foreground w-full truncate text-xs">
                    {c.detail}
                  </span>
                )}
              </Label>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
