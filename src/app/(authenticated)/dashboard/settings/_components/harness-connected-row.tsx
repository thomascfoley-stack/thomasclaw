"use client";

import { CheckCircle2 } from "lucide-react";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { AlertDialog } from "~/components/core/confirm-dialog";

export function HarnessConnectedRow({
  name,
  detail,
  revokeHint,
  replaceLabel,
  onReplace,
  onDisconnect,
  isPending,
}: {
  name: string;
  detail: string;
  revokeHint: string;
  replaceLabel: string;
  onReplace: () => void;
  onDisconnect: () => Promise<void>;
  isPending: boolean;
}) {
  return (
    <div className="bg-muted/30 flex flex-col gap-2 rounded-md border px-3 py-2 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-center gap-2 text-sm">
        <CheckCircle2 className="text-chart-2 h-4 w-4 shrink-0" />
        <span className="shrink-0 font-medium">Connected</span>
        <span className="text-muted-foreground truncate">{detail}</span>
      </div>
      <div className="flex gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={onReplace}
          disabled={isPending}
        >
          {replaceLabel}
        </Button>
        <AlertDialog
          title={`Disconnect ${name}?`}
          description={`HydraSpace deletes its copy and stops using your ${name} plan. ${revokeHint}`}
          confirmLabel="Disconnect"
          onConfirm={onDisconnect}
          isPending={isPending}
          trigger={
            <Button variant="ghost" size="sm" disabled={isPending}>
              {isPending ? <Spinner /> : "Disconnect"}
            </Button>
          }
        />
      </div>
    </div>
  );
}
