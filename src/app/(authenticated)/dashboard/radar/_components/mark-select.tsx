"use client";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import {
  ACCOUNT_MARK_LABELS,
  ACCOUNT_MARKS,
  type AccountMark,
} from "~/server/radar/config";

export function parseAccountMark(v: string): AccountMark {
  return ACCOUNT_MARKS.find((m) => m === v) ?? "in_crm";
}

export function MarkSelect({
  value,
  onChange,
  id,
}: {
  value: AccountMark;
  onChange: (mark: AccountMark) => void;
  id?: string;
}) {
  return (
    <Select value={value} onValueChange={(v) => onChange(parseAccountMark(v))}>
      <SelectTrigger id={id} className="h-11 w-full sm:h-9" aria-label="Mark">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {ACCOUNT_MARKS.map((m) => (
          <SelectItem key={m} value={m}>
            <span className="flex flex-col">
              <span>{ACCOUNT_MARK_LABELS[m].label}</span>
              <span className="text-muted-foreground text-xs">
                {ACCOUNT_MARK_LABELS[m].hint}
              </span>
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
