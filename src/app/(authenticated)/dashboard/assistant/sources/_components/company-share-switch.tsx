"use client";

import { useState } from "react";
import { trpc, type RouterOutputs } from "~/clients/trpc";
import {
  showSuccessToast,
  showTrpcErrorToast,
} from "~/components/core/toast-notifications";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "~/components/ui/alert-dialog";
import { Label } from "~/components/ui/label";
import { Spinner } from "~/components/ui/spinner";
import { Switch } from "~/components/ui/switch";
import { backfillLabel } from "~/server/assistant/sources/sources.schema";

type Source = RouterOutputs["assistant"]["sources"]["list"]["sources"][number];

function items(count: number): string {
  return `${count} item${count === 1 ? "" : "s"}`;
}

function statusLine(source: Source, companyName: string): string {
  if (source.shareWithCompany) {
    const paused =
      source.status === "paused"
        ? " Paused: nothing new flows in until you resume."
        : "";
    return `${items(source.companyCount)} in the ${companyName} company brain, readable by every employee's agent.${paused}`;
  }
  if (source.companyCount > 0) {
    return `${items(source.companyCount)} still being removed from the company brain.`;
  }
  return "Off: only you and your own agents read this source.";
}

// "Share with the company brain" on one source, for employees. Both ways ask
// first: on says exactly what flows in and who reads it, off says what is
// deleted.
export function CompanyShareSwitch({
  source,
  companyName,
}: {
  source: Source;
  companyName: string;
}) {
  const utils = trpc.useUtils();
  const [open, setOpen] = useState(false);
  const setShare = trpc.assistant.sources.setCompanyShare.useMutation({
    onSuccess: () => {
      void utils.assistant.sources.list.invalidate();
      void utils.office.spaces.listItems.invalidate();
    },
  });

  if (source.companyShare === null) {
    return (
      <p className="text-muted-foreground text-xs">
        {source.label} stays private to you; it can’t be shared with the company
        brain.
      </p>
    );
  }
  if (source.exclusions.allConversations && !source.shareWithCompany) {
    return (
      <p className="text-muted-foreground text-xs">
        This source reads direct messages, so it stays private to you; it can’t
        be shared with the company brain.
      </p>
    );
  }

  const sharing = source.shareWithCompany;
  const unavailable =
    source.status === "revoked" || source.status === "disconnected";
  const channels = source.exclusions.channels.length;
  const switchId = `company-share-${source.id}`;

  const confirm = async () => {
    try {
      const result = await setShare.mutateAsync({
        sourceId: source.id,
        share: !sharing,
      });
      setOpen(false);
      showSuccessToast(
        result.shared
          ? `Sharing with the ${companyName} company brain.`
          : result.remaining > 0
            ? `Stopped sharing. ${items(result.remaining)} are still being removed; this finishes automatically.`
            : "Stopped sharing. Everything this source put in the company brain is deleted.",
      );
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  return (
    <div className="flex min-h-11 items-start justify-between gap-3 rounded-md border p-3">
      <div className="min-w-0 space-y-0.5">
        <Label htmlFor={switchId} className="text-sm font-medium">
          Share with the company brain
        </Label>
        <p className="text-muted-foreground text-xs">
          {statusLine(source, companyName)}
        </p>
      </div>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogTrigger asChild>
          <Switch
            id={switchId}
            checked={sharing}
            disabled={unavailable || setShare.isPending}
            className="mt-0.5"
          />
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {sharing
                ? `Stop sharing ${source.label}?`
                : `Share ${source.label} with everyone at ${companyName}?`}
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              {sharing ? (
                <div className="space-y-2">
                  <p>
                    Everything this source put in the {companyName} company
                    brain ({items(source.companyCount)}) is deleted from it, and
                    nothing new flows in.
                  </p>
                  <p>
                    Your own copy and monitoring stay as they are. Items HydraDB
                    is still indexing are removed as soon as it allows.
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  <p>
                    <span className="text-foreground font-medium">
                      What flows in:
                    </span>{" "}
                    {source.companyShare}
                  </p>
                  <p>
                    <span className="text-foreground font-medium">From:</span>{" "}
                    {channels > 0
                      ? `the ${channels} channel${channels === 1 ? "" : "s"} you picked, `
                      : ""}
                    {backfillLabel(source.backfillDays).toLowerCase()} now, then
                    every new or changed item as it syncs
                    {source.status === "paused" ? " once you resume" : ""}.
                  </p>
                  <p>
                    <span className="text-foreground font-medium">
                      Who reads it:
                    </span>{" "}
                    everyone at {companyName}. Each item carries your name and
                    this source, and every employee’s agent searches the company
                    brain on every turn and can quote it.
                  </p>
                  <p>
                    Your own copy is unchanged. Turning this off deletes
                    everything this source put there; so does removing the
                    source or your account leaving {companyName}.
                  </p>
                </div>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={setShare.isPending}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              variant={sharing ? "destructive" : "default"}
              disabled={setShare.isPending}
              onClick={(event) => {
                event.preventDefault();
                void confirm();
              }}
            >
              {setShare.isPending ? <Spinner /> : null}
              {sharing ? "Stop and delete copies" : "Share"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
