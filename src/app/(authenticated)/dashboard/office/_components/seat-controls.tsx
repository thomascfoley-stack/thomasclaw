"use client";

import { useState } from "react";
import { Armchair, Share2 } from "lucide-react";
import { trpc } from "~/clients/trpc";
import {
  showSuccessToast,
  showTrpcErrorToast,
} from "~/components/core/toast-notifications";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Spinner } from "~/components/ui/spinner";
import { Switch } from "~/components/ui/switch";
import { canSeatBot, HEADLINE_MAX } from "~/server/office/spaces/seatable";
import type { OfficeBot } from "./office-model";

// Seat one of your own bots in a space, give it a headline, and decide
// whether its work is shared. The preview says exactly what members see
// at each setting, so nothing is shared by surprise.
export function SeatControls({
  bot,
  spaceId,
}: {
  bot: OfficeBot;
  // Limit the controls to one space (the space's own floor).
  spaceId?: string;
}) {
  const utils = trpc.useUtils();
  const spaces = trpc.office.spaces.list.useQuery(undefined, {
    staleTime: 30_000,
  });
  const seats = trpc.office.spaces.mySeats.useQuery(undefined, {
    staleTime: 15_000,
  });
  const seat = trpc.office.spaces.seat.useMutation();
  const unseat = trpc.office.spaces.unseat.useMutation();
  const setSharing = trpc.office.spaces.setSharing.useMutation();
  const shareResult = trpc.office.spaces.shareTaskResult.useMutation();
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const allowed = canSeatBot(bot);
  const list = (spaces.data ?? []).filter(
    (s) => !spaceId || s.id === spaceId,
  );
  if (list.length === 0) return null;
  if (!allowed.ok) {
    return (
      <p className="text-muted-foreground text-xs">
        <Armchair className="mr-1 inline size-3.5 align-text-bottom" />
        {allowed.reason}
      </p>
    );
  }

  const refresh = () =>
    Promise.all([
      utils.office.spaces.mySeats.invalidate(),
      utils.office.spaces.getOffice.invalidate(),
      utils.office.spaces.listItems.invalidate(),
    ]);
  const seatOf = (id: string) =>
    seats.data?.find((s) => s.spaceId === id && s.botId === bot.id) ?? null;
  const headlineFor = (id: string) =>
    drafts[id] ?? seatOf(id)?.headline ?? "";

  const handleSeat = async (id: string, seated: boolean) => {
    try {
      if (seated) {
        await seat.mutateAsync({
          spaceId: id,
          botId: bot.id,
          headline: headlineFor(id) || undefined,
        });
      } else {
        await unseat.mutateAsync({ spaceId: id, botId: bot.id });
      }
      await refresh();
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };
  const handleHeadline = async (id: string) => {
    try {
      await seat.mutateAsync({
        spaceId: id,
        botId: bot.id,
        headline: headlineFor(id) || undefined,
      });
      showSuccessToast("Headline saved");
      await refresh();
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };
  const handleSharing = async (id: string, shareWork: boolean) => {
    try {
      await setSharing.mutateAsync({ spaceId: id, botId: bot.id, shareWork });
      await refresh();
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };
  const handleShareResult = async (id: string, name: string) => {
    if (bot.action?.kind !== "schedule") return;
    try {
      await shareResult.mutateAsync({ spaceId: id, jobId: bot.action.jobId });
      showSuccessToast(`Shared the latest result with ${name}`);
      await refresh();
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  return (
    <div className="flex flex-col gap-2.5">
      {list.map((space) => {
        const current = seatOf(space.id);
        const seated = !!current;
        const busy = seat.isPending || unseat.isPending;
        return (
          <div
            key={space.id}
            className="bg-muted/40 flex flex-col gap-2 rounded-lg px-3 py-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <Label
                htmlFor={`seat-${space.id}`}
                className="flex min-w-0 flex-wrap items-center gap-1.5 text-sm leading-snug"
              >
                <span className="min-w-0 wrap-anywhere">
                  <Armchair className="mr-1.5 inline size-4 align-text-bottom" />
                  {seated ? `Seated in ${space.name}` : `Seat in ${space.name}`}
                </span>
                {current?.shareWork && (
                  <Badge variant="secondary" className="text-[10px]">
                    sharing work
                  </Badge>
                )}
              </Label>
              <Switch
                id={`seat-${space.id}`}
                checked={seated}
                disabled={busy}
                onCheckedChange={(on) => void handleSeat(space.id, on)}
              />
            </div>
            {seated ? (
              <>
                <div className="flex gap-1.5">
                  <Input
                    value={headlineFor(space.id)}
                    maxLength={HEADLINE_MAX}
                    placeholder="One line members see, e.g. Watches the support inbox"
                    className="h-8 text-xs"
                    onChange={(e) =>
                      setDrafts((d) => ({ ...d, [space.id]: e.target.value }))
                    }
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 shrink-0"
                    disabled={
                      seat.isPending ||
                      headlineFor(space.id) === (current?.headline ?? "")
                    }
                    onClick={() => void handleHeadline(space.id)}
                  >
                    {seat.isPending ? <Spinner className="size-3.5" /> : "Save"}
                  </Button>
                </div>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <Label
                      htmlFor={`share-${space.id}`}
                      className="flex items-center gap-1.5 text-xs"
                    >
                      <Share2 className="size-3.5" />
                      Share its work
                    </Label>
                    <p className="text-muted-foreground mt-0.5 text-[11px] leading-snug">
                      {current?.shareWork
                        ? "Members see what it's on, its activity and what it waits on, and every new line it reports goes into the space's memory."
                        : "Off: members see only its name, status and your headline. Nothing it reports leaves your office."}
                    </p>
                  </div>
                  <Switch
                    id={`share-${space.id}`}
                    checked={current?.shareWork ?? false}
                    disabled={setSharing.isPending}
                    onCheckedChange={(on) => void handleSharing(space.id, on)}
                  />
                </div>
                {bot.action?.kind === "schedule" && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 self-start"
                    disabled={shareResult.isPending}
                    onClick={() => void handleShareResult(space.id, space.name)}
                  >
                    {shareResult.isPending ? (
                      <Spinner className="size-3.5" />
                    ) : (
                      <Share2 className="size-3.5" />
                    )}
                    Share latest result
                  </Button>
                )}
              </>
            ) : (
              <p className="text-muted-foreground text-[11px] leading-snug">
                Members would see its name, status and a headline you write.
                Its work stays private until you turn sharing on.
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}
