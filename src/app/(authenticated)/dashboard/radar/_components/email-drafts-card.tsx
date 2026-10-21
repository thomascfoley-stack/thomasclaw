"use client";

import type { RouterOutputs } from "~/clients/trpc";
import { trpc } from "~/clients/trpc";
import { Badge } from "~/components/ui/badge";
import dayjs from "~/lib/dayjs";
import { ACTION_STATUS_LABELS } from "~/server/radar/config";
import type { ActionStatus } from "~/server/radar/types";
import { EmailDraftEditor } from "./email-draft-editor";

type Account = RouterOutputs["radar"]["getAccount"];

const MAX_DRAFTS = 5;

function statusVariant(
  status: ActionStatus,
): "default" | "outline" | "destructive" | "secondary" {
  switch (status) {
    case "sent":
    case "done_manually":
      return "default";
    case "failed":
    case "unknown":
      return "destructive";
    case "cancelled":
    case "sending":
      return "secondary";
    case "draft":
    case "approved":
      return "outline";
  }
}

// The account's email drafts (docs/radar-redesign-plan.md 6.3): the open
// draft is editable and saves to the user's Gmail drafts; earlier ones show
// as one line each. Rendered only when there is something to show.
export function EmailDraftsCard({ account }: { account: Account }) {
  const utils = trpc.useUtils();
  const drafts = account.actions
    .filter((a) => a.kind === "email_draft")
    .slice(0, MAX_DRAFTS);

  if (drafts.length === 0) return null;

  const refresh = async () => {
    await Promise.all([
      utils.radar.getAccount.invalidate(),
      utils.radar.getQueue.invalidate(),
    ]);
  };

  return (
    <section aria-label="Email drafts" className="space-y-2">
      <h3 className="text-sm font-medium">Email drafts</h3>
      <ul className="space-y-3">
        {drafts.map((row) =>
          row.status === "draft" && row.draft ? (
            <li key={`${row.id}-${row.previewHash ?? ""}`}>
              <EmailDraftEditor
                row={row}
                companyId={account.company.id}
                drafting={account.drafting.active}
                onChanged={refresh}
              />
            </li>
          ) : (
            <li
              key={row.id}
              className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm"
            >
              <Badge variant={statusVariant(row.status)}>
                {ACTION_STATUS_LABELS[row.status]}
              </Badge>
              <span className="min-w-0 truncate">{row.summary}</span>
              <span className="text-muted-foreground text-xs">
                {dayjs(row.createdAt).fromNow()}
                {row.status === "sent" ? " · in your Gmail drafts" : ""}
              </span>
            </li>
          ),
        )}
      </ul>
    </section>
  );
}
