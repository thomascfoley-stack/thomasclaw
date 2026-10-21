"use client";

import type { RouterOutputs } from "~/clients/trpc";
import { Badge } from "~/components/ui/badge";
import dayjs from "~/lib/dayjs";
import {
  ACTION_KIND_LABELS,
  ACTION_STATUS_LABELS,
} from "~/server/radar/config";
import type { ActionStatus } from "~/server/radar/types";

type ActionRow = RouterOutputs["radar"]["getAccount"]["actions"][number];

type StatusVariant = "default" | "outline" | "destructive" | "secondary";

const STATUS_VARIANT: Record<ActionStatus, StatusVariant> = {
  draft: "outline",
  approved: "outline",
  sending: "secondary",
  sent: "default",
  failed: "destructive",
  unknown: "destructive",
  cancelled: "secondary",
  done_manually: "default",
};

function localPart(email: string): string {
  const at = email.indexOf("@");
  return at > 0 ? email.slice(0, at) : email;
}

// The account's action ledger, newest first (docs/radar-redesign-plan.md
// 5.6, 6.1): what was drafted, approved, sent or logged, by whom.
export function AccountHistory({ actions }: { actions: readonly ActionRow[] }) {
  return (
    <section aria-label="History" className="space-y-2">
      <h3 className="text-sm font-medium">History</h3>
      {actions.length === 0 ? (
        <p className="text-muted-foreground text-sm">No actions yet.</p>
      ) : (
        <ul className="divide-border divide-y">
          {actions.map((a) => (
            <li key={a.id} className="space-y-1 py-2 text-sm">
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                <Badge variant="secondary">{ACTION_KIND_LABELS[a.kind]}</Badge>
                <Badge variant={STATUS_VARIANT[a.status]}>
                  {ACTION_STATUS_LABELS[a.status]}
                </Badge>
                <span className="min-w-0 truncate">{a.summary}</span>
              </div>
              <p className="text-muted-foreground text-xs">
                {`${localPart(a.actorEmail)} · `}
                <time
                  dateTime={dayjs(a.createdAt).toISOString()}
                  title={dayjs(a.createdAt).format("MMM D, YYYY h:mm A")}
                >
                  {dayjs(a.createdAt).fromNow()}
                </time>
                {a.error && (
                  <span className="text-destructive">{` · ${a.error}`}</span>
                )}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
