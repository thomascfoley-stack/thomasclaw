"use client";

import { X } from "lucide-react";
import { Badge } from "~/components/ui/badge";

export function CompanyFilterChip({
  name,
  onClear,
}: {
  name: string;
  onClear: () => void;
}) {
  return (
    <Badge asChild variant="secondary" className="h-7 max-w-full gap-1.5 px-3">
      <button
        type="button"
        onClick={onClear}
        aria-label={`Clear the ${name} filter`}
      >
        <span className="truncate">{name}</span>
        <X aria-hidden="true" />
      </button>
    </Badge>
  );
}
