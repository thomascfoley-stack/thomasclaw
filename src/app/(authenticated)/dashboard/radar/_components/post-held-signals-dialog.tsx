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
  showInfoToast,
  showSuccessToast,
  showTrpcErrorToast,
} from "~/components/core/toast-notifications";

// Confirms "Post held signals": baseline rows judged signal go to Slack
// through the normal digest (each at most once).
export function PostHeldSignalsDialog({
  held,
  open,
  onOpenChange,
}: {
  held: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const utils = trpc.useUtils();
  const postHeld = trpc.radar.postHeldSignals.useMutation({
    onSuccess: () => void utils.radar.invalidate(),
  });

  const handleConfirm = async () => {
    try {
      const res = await postHeld.mutateAsync({});
      if (res.released === 0) {
        showInfoToast("No held signals to post");
      } else if (res.dispatched) {
        showSuccessToast(
          `${res.released} held ${res.released === 1 ? "signal" : "signals"} queued for Slack`,
        );
      } else {
        showInfoToast(
          `${res.released} held signals released; the next sync posts them`,
        );
      }
      onOpenChange(false);
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{`Post ${held} held ${held === 1 ? "signal" : "signals"} to Slack?`}</AlertDialogTitle>
          <AlertDialogDescription>
            These came from a rep&apos;s first scan or a CEO-lead dig, so they
            were stored without posting. Only engagements judged a signal in the
            last 30 days are posted, each at most once.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={postHeld.isPending}>
            Cancel
          </AlertDialogCancel>
          <Button
            disabled={postHeld.isPending}
            onClick={() => void handleConfirm()}
          >
            {postHeld.isPending && <Spinner />}
            Post to Slack
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
