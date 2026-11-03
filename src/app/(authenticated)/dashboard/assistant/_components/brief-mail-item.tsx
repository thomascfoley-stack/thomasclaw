import { ExternalLink } from "lucide-react";
import type { AssistantBrief } from "~/server/assistant/brief/brief.schema";
import { ReplyDraftDialog } from "./reply-draft-dialog";

export function BriefMailItem({
  message,
  draftsEnabled,
  sendsEnabled = false,
}: {
  message: AssistantBrief["mail"]["items"][number];
  draftsEnabled: boolean;
  sendsEnabled?: boolean;
}) {
  return (
    <li className="space-y-2 py-4 first:pt-0 last:pb-0">
      <h4 className="text-sm font-medium break-words">
        {message.subject || "No subject"}
      </h4>
      <p className="text-muted-foreground text-sm break-words">
        From: {message.from || "Unknown sender"}
      </p>
      {message.reason && (
        <p className="text-sm break-words">{message.reason}</p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        {message.url.startsWith("https://") && (
          <a
            className="text-primary inline-flex min-h-11 items-center gap-1 text-sm underline underline-offset-4"
            href={message.url}
            target="_blank"
            rel="noopener noreferrer"
          >
            Open in Gmail
            <ExternalLink aria-hidden="true" className="size-3" />
          </a>
        )}
        {draftsEnabled && (
          <ReplyDraftDialog message={message} sendsEnabled={sendsEnabled} />
        )}
      </div>
    </li>
  );
}
