"use client";

import { Send, TriangleAlert } from "lucide-react";
import { type RouterOutputs, trpc } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { SendDraftOutcome } from "./send-draft-outcome";
import { SendDraftPanelSkeleton } from "./send-draft-panel.skeleton";
import { SendDraftPreview } from "./send-draft-preview";

type SendResult = RouterOutputs["assistant"]["send"]["sendDraft"];

// The body of the Send dialog: the draft as Gmail holds it now, then Send /
// Cancel. The preview is read only while the dialog is open, never
// refreshed behind the user's back; a changed draft comes back from the
// send itself and replaces what is shown.
export function SendDraftPanel({
  draftId,
  result,
  sending,
  onSend,
  onClose,
}: {
  draftId: string;
  result: SendResult | undefined;
  sending: boolean;
  onSend: (previewHash: string) => Promise<void>;
  onClose: () => void;
}) {
  const view = trpc.assistant.send.getView.useQuery(
    { draftId },
    {
      retry: false,
      refetchOnMount: "always",
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      gcTime: 0,
    },
  );

  if (result?.outcome === "sent") {
    return (
      <SendDraftOutcome
        outcome={{
          kind: "sent",
          sentAt: result.sentAt,
          url: result.url,
          alreadySent: result.alreadySent,
        }}
      />
    );
  }
  if (result?.outcome === "unknown") {
    return (
      <SendDraftOutcome
        outcome={{ kind: "unknown", notice: result.notice, url: result.url }}
      />
    );
  }
  if (result?.outcome === "in_progress") {
    return (
      <SendDraftOutcome outcome={{ kind: "sending", notice: result.notice }} />
    );
  }
  if (view.isLoading) return <SendDraftPanelSkeleton />;
  if (view.error || !view.data) {
    return (
      <div role="alert" className="space-y-3 text-sm">
        <p className="flex items-start gap-2">
          <TriangleAlert
            aria-hidden="true"
            className="text-destructive mt-0.5 size-4 shrink-0"
          />
          <span className="break-words">
            {view.error?.message ?? "The draft could not be loaded."}
          </span>
        </p>
        <Button
          variant="outline"
          className="min-h-11 sm:min-h-9"
          disabled={view.isFetching}
          onClick={() => void view.refetch()}
        >
          Try again
        </Button>
      </div>
    );
  }

  const data = view.data;
  if (data.state === "sent") {
    return (
      <SendDraftOutcome
        outcome={{
          kind: "sent",
          sentAt: data.sentAt,
          url: data.url,
          alreadySent: true,
        }}
      />
    );
  }
  if (data.state === "unknown") {
    return (
      <SendDraftOutcome
        outcome={{ kind: "unknown", notice: data.notice, url: data.url }}
      />
    );
  }
  if (data.state === "sending") {
    return (
      <SendDraftOutcome
        outcome={{
          kind: "sending",
          notice:
            "This draft is being sent right now. Check back in a minute before trying again.",
        }}
      />
    );
  }

  const notice =
    result?.outcome === "failed" || result?.outcome === "changed"
      ? result.notice
      : data.lastFailure;
  const blocked = data.preview.blocked !== null;

  return (
    <div className="space-y-4">
      {notice && (
        <p
          role="status"
          className="bg-muted flex items-start gap-2 rounded-md p-3 text-sm"
        >
          <TriangleAlert
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0"
          />
          <span className="break-words">{notice}</span>
        </p>
      )}
      <SendDraftPreview preview={data.preview} />
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button
          variant="outline"
          className="min-h-11 sm:min-h-9"
          disabled={sending}
          onClick={onClose}
        >
          Cancel
        </Button>
        <Button
          className="min-h-11 sm:min-h-9"
          disabled={sending || blocked || view.isFetching}
          onClick={() => void onSend(data.previewHash)}
        >
          {sending ? (
            <Spinner className="size-4" />
          ) : (
            <Send aria-hidden="true" className="size-4" />
          )}
          {sending
            ? "Sending…"
            : result?.outcome === "failed" || data.lastFailure
              ? "Try again"
              : "Send"}
        </Button>
      </div>
    </div>
  );
}
