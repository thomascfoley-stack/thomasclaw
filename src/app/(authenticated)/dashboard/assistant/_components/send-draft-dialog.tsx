"use client";

import { useState } from "react";
import { Send } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { trpcToastOnError } from "~/components/core/toast-notifications";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "~/components/ui/dialog";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "~/components/ui/sheet";
import { useIsMobile } from "~/lib/use-is-mobile";
import { SendDraftPanel } from "./send-draft-panel";

const TITLE = "Send this draft";
const DESCRIPTION =
  "This is exactly what Gmail will send, from your own account. It goes out once, when you tap Send.";

// The Send button on an Assistant draft (the brief's reply drafts and the
// Assistant thread's draft cards). Shown only when the sends gate is on;
// the server enforces the same gate, the preview hash and the one-send
// ledger. A Dialog on desktop, a bottom Sheet on mobile.
export function SendDraftDialog({
  draftId,
  label = "Send",
}: {
  draftId: string;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const isMobile = useIsMobile();
  const utils = trpc.useUtils();
  const send = trpc.assistant.send.sendDraft.useMutation({
    onError: trpcToastOnError,
    onSuccess: (result) => {
      if (result.outcome === "changed") {
        utils.assistant.send.getView.setData({ draftId }, result.view);
      } else {
        void utils.assistant.send.getView.invalidate({ draftId });
      }
    },
  });

  const onOpenChange = (next: boolean) => {
    // A send in flight keeps the dialog open so its outcome is seen.
    if (!next && send.isPending) return;
    setOpen(next);
    if (!next) send.reset();
  };

  const panel = open ? (
    <SendDraftPanel
      draftId={draftId}
      result={send.data}
      sending={send.isPending}
      onSend={async (previewHash) => {
        try {
          await send.mutateAsync({ draftId, previewHash, confirm: true });
        } catch {
          // Shown by trpcToastOnError; nothing was sent.
        }
      }}
      onClose={() => onOpenChange(false)}
    />
  ) : null;

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className="min-h-11 sm:min-h-9"
        onClick={() => setOpen(true)}
      >
        <Send aria-hidden="true" className="size-4" />
        {label}
      </Button>
      {isMobile ? (
        <Sheet open={open} onOpenChange={onOpenChange}>
          <SheetContent side="bottom" className="max-h-[90dvh] overflow-y-auto">
            <SheetHeader>
              <SheetTitle>{TITLE}</SheetTitle>
              <SheetDescription>{DESCRIPTION}</SheetDescription>
            </SheetHeader>
            <div className="px-4 pb-4">{panel}</div>
          </SheetContent>
        </Sheet>
      ) : (
        <Dialog open={open} onOpenChange={onOpenChange}>
          <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
            <DialogHeader>
              <DialogTitle>{TITLE}</DialogTitle>
              <DialogDescription>{DESCRIPTION}</DialogDescription>
            </DialogHeader>
            {panel}
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
