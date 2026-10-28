"use client";

import { useState } from "react";
import { BookmarkCheck, Undo2 } from "lucide-react";
import type { RouterOutputs } from "~/clients/trpc";
import { trpc } from "~/clients/trpc";
import {
  showSuccessToast,
  showTrpcErrorToast,
} from "~/components/core/toast-notifications";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/ui/popover";
import { Spinner } from "~/components/ui/spinner";
import dayjs from "~/lib/dayjs";
import {
  ACCOUNT_MARK_LABELS,
  MARK_NOTE_MAX,
  type AccountMark,
} from "~/server/radar/config";
import { MarkSelect } from "./mark-select";

type Account = RouterOutputs["radar"]["getAccount"];

// The account's mark (docs/radar-marks.md): a banner with "Clear mark" when
// marked, otherwise "Mark as..." with an optional note. A mark hides the
// account from the queue, the feed and Slack for good.
export function AccountMark({ account }: { account: Account }) {
  const utils = trpc.useUtils();
  const [open, setOpen] = useState(false);
  const [mark, setMark] = useState<AccountMark>("in_crm");
  const [note, setNote] = useState("");
  const markAccounts = trpc.radar.markAccounts.useMutation();
  const unmark = trpc.radar.unmarkAccount.useMutation();
  const companyId = account.company.id;

  const refresh = async () => {
    await Promise.all([
      utils.radar.getAccount.invalidate(),
      utils.radar.getQueue.invalidate(),
      utils.radar.getFeed.invalidate(),
      utils.radar.getSummary.invalidate(),
      utils.radar.getMarkedAccounts.invalidate(),
    ]);
  };

  const handleMark = async () => {
    try {
      await markAccounts.mutateAsync({
        companyIds: [companyId],
        mark,
        note: note.trim() || undefined,
        source: "manual",
      });
      showSuccessToast(
        `Marked ${ACCOUNT_MARK_LABELS[mark].label}. It won't show in the queue or Slack again.`,
      );
      setOpen(false);
      setNote("");
      await refresh();
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  const handleClear = async () => {
    try {
      await unmark.mutateAsync({ companyId });
      showSuccessToast("Mark cleared. The account is back in the queue.");
      await refresh();
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  if (account.mark) {
    const m = account.mark;
    return (
      <section
        aria-label="Mark"
        className="border-primary/40 bg-primary/10 flex flex-col gap-2 rounded-md border p-3 sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="min-w-0 space-y-0.5 text-sm">
          <p className="flex items-center gap-1.5 font-medium">
            <BookmarkCheck className="size-4 shrink-0" aria-hidden="true" />
            {`Marked ${m.label}`}
          </p>
          <p className="text-muted-foreground text-xs">
            {[
              m.byEmail,
              m.at ? dayjs(m.at).format("MMM D, YYYY") : null,
              m.crmRef ? `matched ${m.crmRef}` : null,
            ]
              .filter((p): p is string => p !== null)
              .join(" · ")}
          </p>
          {m.note && <p className="text-xs">{m.note}</p>}
          <p className="text-muted-foreground text-xs">
            Hidden from the queue, the feed and Slack.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          className="min-h-11 shrink-0 sm:min-h-9"
          disabled={unmark.isPending}
          onClick={() => void handleClear()}
        >
          {unmark.isPending ? <Spinner /> : <Undo2 />}
          Clear mark
        </Button>
      </section>
    );
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="min-h-11 sm:min-h-9">
          <BookmarkCheck />
          Mark as…
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 space-y-3">
        <div className="space-y-1.5">
          <Label htmlFor="account-mark-select">Mark</Label>
          <MarkSelect
            id="account-mark-select"
            value={mark}
            onChange={setMark}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="account-mark-note">Note (optional)</Label>
          <Input
            id="account-mark-note"
            value={note}
            maxLength={MARK_NOTE_MAX}
            placeholder="e.g. Deal open in HubSpot"
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
        <p className="text-muted-foreground text-xs">
          The account leaves the queue, the feed and Slack for good, even on new
          activity. Clear the mark to bring it back.
        </p>
        <Button
          className="w-full"
          disabled={markAccounts.isPending}
          onClick={() => void handleMark()}
        >
          {markAccounts.isPending ? <Spinner /> : <BookmarkCheck />}
          {`Mark ${ACCOUNT_MARK_LABELS[mark].label}`}
        </Button>
      </PopoverContent>
    </Popover>
  );
}
