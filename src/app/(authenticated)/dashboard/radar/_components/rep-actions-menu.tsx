"use client";

import { useState } from "react";
import { History, MoreHorizontal, RotateCcw, UserMinus } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/ui/popover";
import { Spinner } from "~/components/ui/spinner";
import {
  showSuccessToast,
  showTrpcErrorToast,
} from "~/components/core/toast-notifications";
import type { RepStatus } from "~/server/radar/types";
import { RemoveRepDialog } from "./remove-rep-dialog";
import { RepEventsSheet } from "./rep-events-sheet";

export function RepActionsMenu({
  repId,
  repName,
  status,
}: {
  repId: string;
  repName: string;
  status: RepStatus;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const utils = trpc.useUtils();
  const restoreRep = trpc.radar.restoreRep.useMutation({
    onSuccess: () => {
      void utils.radar.getReps.invalidate();
      void utils.radar.getRepEvents.invalidate();
    },
  });

  const handleRestore = async () => {
    try {
      await restoreRep.mutateAsync({ repId });
      showSuccessToast(`Restored ${repName}`);
      setMenuOpen(false);
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  return (
    <>
      <Popover open={menuOpen} onOpenChange={setMenuOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Actions for ${repName}`}
          >
            <MoreHorizontal />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-52 p-1">
          <div role="menu" className="flex flex-col">
            {status !== "excluded" && (
              <Button
                role="menuitem"
                variant="ghost"
                className="text-destructive hover:text-destructive justify-start"
                onClick={() => {
                  setMenuOpen(false);
                  setRemoveOpen(true);
                }}
              >
                <UserMinus />
                Remove from Radar
              </Button>
            )}
            {status !== "active" && (
              <Button
                role="menuitem"
                variant="ghost"
                className="justify-start"
                disabled={restoreRep.isPending}
                onClick={() => void handleRestore()}
              >
                {restoreRep.isPending ? <Spinner /> : <RotateCcw />}
                Restore
              </Button>
            )}
            <Button
              role="menuitem"
              variant="ghost"
              className="justify-start"
              onClick={() => {
                setMenuOpen(false);
                setHistoryOpen(true);
              }}
            >
              <History />
              History
            </Button>
          </div>
        </PopoverContent>
      </Popover>

      <RemoveRepDialog
        repId={repId}
        repName={repName}
        open={removeOpen}
        onOpenChange={setRemoveOpen}
      />
      <RepEventsSheet
        repId={repId}
        repName={repName}
        open={historyOpen}
        onOpenChange={setHistoryOpen}
      />
    </>
  );
}
