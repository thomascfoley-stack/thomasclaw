"use client";

import { MarkAccountsDialog } from "./mark-accounts-dialog";
import { MarkedAccountsSheet } from "./marked-accounts-sheet";
import type { RadarParams } from "./radar-format";

// Mark accounts you already handled, and review what is marked.
export function QueueMarkToolbar({
  params,
  update,
}: {
  params: RadarParams;
  update: (patch: Partial<RadarParams>) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <MarkAccountsDialog params={params} />
      <MarkedAccountsSheet
        onOpenAccount={(companyId) => update({ companyId })}
      />
    </div>
  );
}
