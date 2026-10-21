"use client";

import { trpc } from "~/clients/trpc";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "~/components/ui/alert-dialog";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import {
  showErrorToast,
  showInfoToast,
  showSuccessToast,
  showTrpcErrorToast,
} from "~/components/core/toast-notifications";

export type ActionDraft = {
  action: { id: string; summary: string };
  previewHash: string;
  previewLines: string[];
  channelLabel: string;
  asEmail: string | null;
};

// The preview is the contract (docs/radar-redesign-plan.md 6.7): the user
// approves exactly what is shown, and the server refuses a changed one.
export function ApproveActionDialog({
  open,
  onOpenChange,
  draft,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  draft: ActionDraft | null;
  onDone: () => void;
}) {
  const approve = trpc.radar.approveAction.useMutation();
  const cancel = trpc.radar.cancelAction.useMutation();

  const handleCancel = async () => {
    if (draft) {
      try {
        await cancel.mutateAsync({ actionId: draft.action.id });
      } catch {
        // A draft that is already gone needs no toast.
      }
    }
    onOpenChange(false);
  };

  const handleApprove = async () => {
    if (!draft) return;
    try {
      const res = await approve.mutateAsync({
        actionId: draft.action.id,
        previewHash: draft.previewHash,
      });
      const o = res.outcome;
      if (o.outcome === "sent") {
        showSuccessToast(`Posted to ${draft.channelLabel}`);
      } else if (o.outcome === "released") {
        showErrorToast(
          `Slack refused the post (${o.error}). Try again or check Settings → Slack.`,
        );
      } else if (o.outcome === "unknown") {
        showInfoToast(
          `Slack did not confirm the post. Check ${draft.channelLabel} before posting again.`,
        );
      } else {
        showInfoToast("Nothing to post");
      }
      onDone();
      onOpenChange(false);
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  const pending = approve.isPending || cancel.isPending;

  return (
    <AlertDialog
      open={open}
      onOpenChange={(o) => {
        if (!o && !pending) void handleCancel();
      }}
    >
      <AlertDialogContent className="max-w-lg">
        <AlertDialogHeader>
          <AlertDialogTitle>
            {draft?.action.summary ?? "Post to Slack"}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {draft
              ? `Posts to ${draft.channelLabel} as ${draft.asEmail ?? "the Radar sender"}. A Slack post cannot be unsent.`
              : "A Slack post cannot be unsent."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="bg-muted/40 max-h-72 overflow-y-auto rounded-md border p-3 text-xs whitespace-pre-wrap">
          {draft?.previewLines.join("\n") ?? ""}
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel
            disabled={pending}
            onClick={(e) => {
              e.preventDefault();
              void handleCancel();
            }}
          >
            Cancel
          </AlertDialogCancel>
          <Button
            disabled={pending || !draft}
            onClick={() => void handleApprove()}
          >
            {approve.isPending && <Spinner />}
            Post to Slack
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
