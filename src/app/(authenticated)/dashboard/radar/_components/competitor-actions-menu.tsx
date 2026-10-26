"use client";

import { useState } from "react";
import {
  MoreHorizontal,
  Pause,
  Pencil,
  Play,
  UsersRound,
} from "lucide-react";
import type { RouterOutputs } from "~/clients/trpc";
import { trpc } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/ui/popover";
import { Spinner } from "~/components/ui/spinner";
import {
  showInfoToast,
  showSuccessToast,
  showTrpcErrorToast,
} from "~/components/core/toast-notifications";
import { EditCompetitorDialog } from "./edit-competitor-dialog";

type Competitor = RouterOutputs["radar"]["getCompetitors"]["competitors"][number];

export function CompetitorActionsMenu({
  competitor,
  rosterScanActive,
}: {
  competitor: Competitor;
  rosterScanActive: boolean;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const utils = trpc.useUtils();
  const invalidate = () => {
    void utils.radar.getCompetitors.invalidate();
    void utils.radar.getReps.invalidate();
    void utils.radar.getSummary.invalidate();
  };
  const refreshRoster = trpc.radar.refreshCompetitorRoster.useMutation({
    onSuccess: invalidate,
  });
  const setActive = trpc.radar.setCompetitorActive.useMutation({
    onSuccess: invalidate,
  });
  const busy = refreshRoster.isPending || setActive.isPending;

  const handleRefresh = async () => {
    try {
      const result = await refreshRoster.mutateAsync({
        competitorId: competitor.id,
      });
      if (result.status === "started") {
        showSuccessToast(
          `Refreshing ${competitor.name}'s roster. Changes arrive in 5 to 20 minutes.`,
        );
      } else {
        showInfoToast(result.message);
      }
      setMenuOpen(false);
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  const handleToggleActive = async () => {
    try {
      await setActive.mutateAsync({
        competitorId: competitor.id,
        active: !competitor.active,
      });
      showSuccessToast(
        competitor.active
          ? `Paused ${competitor.name}. Its reps are kept but not scanned.`
          : `Resumed ${competitor.name}.`,
      );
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
            aria-label={`Actions for ${competitor.name}`}
          >
            {busy ? <Spinner size="sm" /> : <MoreHorizontal />}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-56 p-1">
          <div role="menu" className="flex flex-col">
            {competitor.active && (
              <Button
                role="menuitem"
                variant="ghost"
                className="justify-start"
                disabled={busy || rosterScanActive}
                onClick={() => void handleRefresh()}
              >
                <UsersRound />
                {rosterScanActive ? "Roster scan running" : "Refresh roster"}
              </Button>
            )}
            <Button
              role="menuitem"
              variant="ghost"
              className="justify-start"
              disabled={busy}
              onClick={() => {
                setMenuOpen(false);
                setEditOpen(true);
              }}
            >
              <Pencil />
              Edit
            </Button>
            <Button
              role="menuitem"
              variant="ghost"
              className="justify-start"
              disabled={busy}
              onClick={() => void handleToggleActive()}
            >
              {competitor.active ? <Pause /> : <Play />}
              {competitor.active ? "Pause" : "Resume"}
            </Button>
          </div>
        </PopoverContent>
      </Popover>
      <EditCompetitorDialog
        competitor={competitor}
        open={editOpen}
        onOpenChange={setEditOpen}
      />
    </>
  );
}
