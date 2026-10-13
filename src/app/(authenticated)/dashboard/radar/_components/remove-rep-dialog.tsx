"use client";

import { useState } from "react";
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
import { Label } from "~/components/ui/label";
import { Spinner } from "~/components/ui/spinner";
import { Textarea } from "~/components/ui/textarea";
import {
  showSuccessToast,
  showTrpcErrorToast,
} from "~/components/core/toast-notifications";

const REASON_MAX = 200;

export function RemoveRepDialog({
  repId,
  repName,
  open,
  onOpenChange,
}: {
  repId: string;
  repName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [reason, setReason] = useState("");
  const utils = trpc.useUtils();
  const excludeRep = trpc.radar.excludeRep.useMutation({
    onSuccess: () => {
      void utils.radar.getReps.invalidate();
      void utils.radar.getRepEvents.invalidate();
    },
  });

  const handleConfirm = async () => {
    try {
      const trimmed = reason.trim();
      await excludeRep.mutateAsync({
        repId,
        ...(trimmed ? { reason: trimmed.slice(0, REASON_MAX) } : {}),
      });
      showSuccessToast(`Removed ${repName} from Radar`);
      setReason("");
      onOpenChange(false);
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{`Remove ${repName} from Radar?`}</AlertDialogTitle>
          <AlertDialogDescription>
            Their activity stops being scanned and the weekly roster refresh
            will never add them back. Signals they already made stay. You can
            restore them later.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="space-y-2">
          <Label htmlFor={`remove-reason-${repId}`}>Reason (optional)</Label>
          <Textarea
            id={`remove-reason-${repId}`}
            value={reason}
            maxLength={REASON_MAX}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Not customer-facing"
            rows={2}
          />
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={excludeRep.isPending}>
            Cancel
          </AlertDialogCancel>
          <Button
            variant="destructive"
            disabled={excludeRep.isPending}
            onClick={() => void handleConfirm()}
          >
            {excludeRep.isPending && <Spinner />}
            Remove
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
