"use client";

import { Undo2 } from "lucide-react";
import type { RouterOutputs } from "~/clients/trpc";
import { trpc } from "~/clients/trpc";
import {
  showSuccessToast,
  showTrpcErrorToast,
} from "~/components/core/toast-notifications";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import dayjs from "~/lib/dayjs";
import { ACCOUNT_MARK_LABELS } from "~/server/radar/config";

type Marked = RouterOutputs["radar"]["getMarkedAccounts"]["items"][number];

export function MarkedAccountRow({
  item,
  onOpen,
}: {
  item: Marked;
  onOpen: (companyId: string) => void;
}) {
  const utils = trpc.useUtils();
  const unmark = trpc.radar.unmarkAccount.useMutation({
    onSuccess: () => {
      void utils.radar.getMarkedAccounts.invalidate();
      void utils.radar.getQueue.invalidate();
      void utils.radar.getFeed.invalidate();
      void utils.radar.getSummary.invalidate();
      void utils.radar.getAccount.invalidate();
    },
  });

  const handleClear = async () => {
    try {
      await unmark.mutateAsync({ companyId: item.id });
      showSuccessToast(`${item.name} is back in the queue.`);
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  return (
    <li className="flex items-start gap-3 py-3">
      <button
        type="button"
        className="min-h-11 min-w-0 flex-1 text-left"
        onClick={() => onOpen(item.id)}
      >
        <span className="flex flex-wrap items-center gap-2">
          <span className="truncate text-sm font-medium">{item.name}</span>
          <Badge variant="secondary">
            {ACCOUNT_MARK_LABELS[item.mark].label}
          </Badge>
        </span>
        <span className="text-muted-foreground block truncate text-xs">
          {[
            item.markedByEmail,
            item.markedAt ? dayjs(item.markedAt).format("MMM D, YYYY") : null,
            item.crmRef,
            item.lastSignalAt
              ? `last activity ${dayjs(item.lastSignalAt).fromNow()}`
              : null,
          ]
            .filter((p): p is string => p !== null)
            .join(" · ")}
        </span>
        {item.note && (
          <span className="block truncate text-xs">{item.note}</span>
        )}
      </button>
      <Button
        variant="ghost"
        size="sm"
        className="min-h-11 shrink-0 sm:min-h-9"
        disabled={unmark.isPending}
        onClick={() => void handleClear()}
        aria-label={`Clear the mark on ${item.name}`}
      >
        {unmark.isPending ? <Spinner /> : <Undo2 />}
        Clear
      </Button>
    </li>
  );
}
