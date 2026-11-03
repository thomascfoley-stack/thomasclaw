import { TriangleAlert } from "lucide-react";
import type { RouterOutputs } from "~/clients/trpc";
import { GmailLink } from "./gmail-link";

type ReadyView = Extract<
  RouterOutputs["assistant"]["send"]["getView"],
  { state: "ready" }
>;

// Exactly what Gmail will send: the fields the preview hash covers, shown as
// escaped text. Draft content is untrusted; nothing here is rendered as HTML.
export function SendDraftPreview({
  preview,
}: {
  preview: ReadyView["preview"];
}) {
  const rows = [
    { label: "From", value: preview.from ?? "Your Gmail" },
    { label: "To", value: preview.to },
    { label: "Cc", value: preview.cc },
    { label: "Bcc", value: preview.bcc },
    { label: "Subject", value: preview.subject || "No subject" },
  ].filter((row) => row.label === "To" || row.value);

  return (
    <div className="space-y-3">
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
        {rows.map((row) => (
          <div key={row.label} className="contents">
            <dt className="text-muted-foreground">{row.label}</dt>
            <dd className="min-w-0 break-words">{row.value || "None"}</dd>
          </div>
        ))}
      </dl>
      <div className="bg-muted/40 max-h-72 overflow-y-auto rounded-md border p-3 text-sm break-words whitespace-pre-wrap">
        {preview.body || "This draft has no text."}
      </div>
      {preview.formattedCopy && (
        <p className="text-muted-foreground text-xs">
          This draft was edited in Gmail, so a formatted copy of this text goes
          out with it.
        </p>
      )}
      {preview.blocked && (
        <p className="bg-muted flex items-start gap-2 rounded-md p-3 text-sm">
          <TriangleAlert
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0"
          />
          <span>{preview.blocked.notice}</span>
        </p>
      )}
      <GmailLink url={preview.draftUrl} label="Open in Gmail drafts" />
    </div>
  );
}
