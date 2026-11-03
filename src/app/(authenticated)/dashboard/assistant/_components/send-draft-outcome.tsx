import { CheckCircle2, TriangleAlert } from "lucide-react";
import { Spinner } from "~/components/ui/spinner";
import dayjs from "~/lib/dayjs";
import { GmailLink } from "./gmail-link";

type Outcome =
  | { kind: "sent"; sentAt: string; url: string; alreadySent: boolean }
  | { kind: "unknown"; notice: string; url: string }
  | { kind: "sending"; notice: string };

// The end states of a send: sent, may have been sent (check Gmail Sent,
// never retried), or a send still in flight.
export function SendDraftOutcome({ outcome }: { outcome: Outcome }) {
  if (outcome.kind === "sent") {
    return (
      <div role="status" className="space-y-2 text-sm">
        <p className="flex items-start gap-2 font-medium">
          <CheckCircle2 aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span>
            {outcome.alreadySent
              ? "This draft was already sent"
              : "Sent from your Gmail"}{" "}
            {dayjs(outcome.sentAt).format("MMM D, h:mm A")}.
          </span>
        </p>
        <GmailLink url={outcome.url} label="Open in Gmail Sent" />
      </div>
    );
  }
  if (outcome.kind === "unknown") {
    return (
      <div role="status" className="space-y-2 text-sm">
        <p className="flex items-start gap-2 font-medium">
          <TriangleAlert
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0"
          />
          <span>Check Gmail Sent</span>
        </p>
        <p className="bg-muted rounded-md p-3 break-words">{outcome.notice}</p>
        <GmailLink url={outcome.url} label="Open Gmail Sent" />
      </div>
    );
  }
  return (
    <div role="status" className="space-y-2 text-sm">
      <p className="flex items-center gap-2 font-medium">
        <Spinner className="size-4" />
        <span>Sending</span>
      </p>
      <p className="text-muted-foreground break-words">{outcome.notice}</p>
    </div>
  );
}
