"use client";

import { useEffect, useRef, useState } from "react";
import { trpc } from "~/clients/trpc";
import Link from "next/link";
import dayjs from "~/lib/dayjs";
import { Card, CardContent } from "~/components/ui/card";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "~/components/ui/sheet";
import { AgentsCard } from "./agents-card";
import { BotDetail } from "./bot-detail";
import { LatestActivity } from "./latest-activity";
import { OfficeFilters } from "./office-filters";
import { OfficeStats } from "./office-stats";
import { OfficeWorld } from "./office-world";
import { FreeTimeButton } from "./free-time-button";
import { SmokeBreakCard, type SmokeBreaksData } from "./smoke-break-card";
import { SpaceSwitcher } from "./space-switcher";
import { useBelowLg } from "./use-below-lg";
import { WaitingInbox } from "./waiting-inbox";
import {
  freshWaitingIds,
  REFRESH_MS,
  type BotStatus,
  type OfficeBot,
  type OfficeData,
  type Place,
} from "./office-model";

const SEEN_KEY = "office:inbox-seen";

const FREE_TIME_HOURS = { from: 4, until: 6 };

export function OfficeScene({
  data,
  smokeBreaksPreview,
}: {
  data: OfficeData;
  // Sample data for a page that renders the scene without tRPC.
  smokeBreaksPreview?: SmokeBreaksData;
}) {
  // Below lg the side column sits under the map, so a bot opens in a sheet.
  const inSheet = useBelowLg();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [team, setTeam] = useState("all");
  const [status, setStatus] = useState<BotStatus | "all">("all");
  const [nowMs, setNowMs] = useState(() => dayjs().valueOf());
  const [places, setPlaces] = useState<Map<string, Place>>(() => new Map());
  // When the inbox was last looked at, from the previous visit: items newer
  // than this are marked. The mark is written when the page is left.
  const [seenAt, setSeenAt] = useState<number | null>(null);
  const [replayId, setReplayId] = useState<string | null>(null);
  const smokeQuery = trpc.office.getSmokeBreaks.useQuery(undefined, {
    enabled: !smokeBreaksPreview,
    // Every few seconds while a night is running, so lines land live.
    refetchInterval: (query) =>
      query.state.data?.breaks[0]?.status === "running" ? 4_000 : 30_000,
  });
  const smokeBreaks = smokeBreaksPreview ?? smokeQuery.data;
  // Where the viewer's own bots sit: a plaque on the map, badges on the panel.
  const seatsQuery = trpc.office.spaces.mySeats.useQuery(undefined, {
    enabled: !smokeBreaksPreview,
    staleTime: 15_000,
  });
  const seats = seatsQuery.data ?? [];
  const plaques = new Set(seats.map((s) => s.botId));
  const seatedIn = (botId: string) =>
    seats
      .filter((s) => s.botId === botId)
      .map((s) => ({
        spaceId: s.spaceId,
        spaceName: s.spaceName,
        shareWork: s.shareWork,
      }));
  const replayNight = replayId
    ? (smokeBreaks?.breaks.find((b) => b.id === replayId) ?? null)
    : null;
  const liveNight =
    smokeBreaks?.breaks[0]?.status === "running" ? smokeBreaks.breaks[0] : null;
  const hour = dayjs(nowMs).hour();
  const freeTime =
    (hour >= FREE_TIME_HOURS.from && hour < FREE_TIME_HOURS.until) ||
    replayNight !== null ||
    liveNight !== null;
  const detailRef = useRef<HTMLDivElement>(null);
  const { bots, feed } = data;

  useEffect(() => {
    const clock = window.setInterval(
      () => setNowMs(dayjs().valueOf()),
      REFRESH_MS,
    );
    return () => window.clearInterval(clock);
  }, []);

  useEffect(() => {
    try {
      const stored = Number(localStorage.getItem(SEEN_KEY));
      setSeenAt(Number.isFinite(stored) && stored > 0 ? stored : 0);
    } catch {
      setSeenAt(null);
    }
    const markSeen = () => {
      try {
        localStorage.setItem(SEEN_KEY, String(dayjs().valueOf()));
      } catch {
        // Private mode: nothing to remember.
      }
    };
    const onHide = () => {
      if (document.visibilityState === "hidden") markSeen();
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", markSeen);
    return () => {
      markSeen();
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", markSeen);
    };
  }, []);

  // The tab title carries the count, so it reads from any other tab. Set
  // again a moment later and on every clock tick, because streamed page
  // metadata can overwrite it once after load.
  const waitingCount = bots.reduce((n, b) => n + b.waitingOn.length, 0);
  useEffect(() => {
    const title = waitingCount ? `(${waitingCount}) Bot Office` : "Bot Office";
    document.title = title;
    const again = window.setTimeout(() => {
      document.title = title;
    }, 1500);
    return () => window.clearTimeout(again);
  }, [waitingCount, nowMs]);

  const isHidden = (bot: OfficeBot) =>
    (team !== "all" && bot.team !== team) ||
    (status !== "all" && bot.status !== status);
  const teams = [...new Set(bots.map((b) => b.team))];
  const selected = bots.find((b) => b.id === selectedId) ?? null;
  const feedName = feed?.name ?? null;
  const placeOf = (id: string): Place => places.get(id) ?? "desk";

  const select = (id: string) => {
    setSelectedId(id);
    if (inSheet) return;
    window.setTimeout(() => {
      const el = detailRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      if (r.top > window.innerHeight - 80 || r.bottom < 0) {
        el.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }, 30);
  };

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-4 p-3 md:p-5">
      <title>
        {waitingCount ? `(${waitingCount}) Bot Office` : "Bot Office"}
      </title>
      {!smokeBreaksPreview && <SpaceSwitcher current={null} />}
      <OfficeStats
        data={data}
        nowMs={nowMs}
        status={status}
        onStatus={setStatus}
      />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start">
        <div className="min-w-0">
          {bots.length === 0 && (
            <p className="text-muted-foreground mb-2 text-sm">
              Nobody is in the office yet. Make an{" "}
              <Link href="/dashboard" className="underline">
                agent
              </Link>
              , add a scheduled task, or connect Grok Bot.
            </p>
          )}
          <OfficeWorld
            bots={bots}
            places={places}
            selectedId={selectedId}
            onSelect={select}
            onDeselect={() => setSelectedId(null)}
            isHidden={isHidden}
            onPlaces={setPlaces}
            freeTime={freeTime}
            plaques={plaques}
            freshIds={freshWaitingIds(bots, seenAt)}
            focusTeam={team}
            onStopReplay={() => setReplayId(null)}
            replay={
              liveNight
                ? { lines: liveNight.transcript, live: true }
                : replayNight
                  ? { lines: replayNight.transcript, live: false }
                  : null
            }
            toolbarEnd={
              smokeBreaksPreview ? null : (
                <FreeTimeButton live={liveNight !== null} />
              )
            }
            toolbarStart={
              <OfficeFilters
                bots={bots}
                teams={teams}
                team={team}
                status={status}
                onTeam={setTeam}
              />
            }
          />
        </div>

        <aside className="flex min-w-0 flex-col gap-4 lg:sticky lg:top-4 lg:max-h-[calc(100dvh-6rem)] lg:overflow-y-auto">
          {!inSheet && selected && (
            <Card ref={detailRef} className="py-4" aria-label="Selected bot">
              <CardContent className="px-4">
                <BotDetail
                  bot={selected}
                  place={placeOf(selected.id)}
                  nowMs={nowMs}
                  feedName={feedName}
                  hiddenByFilter={isHidden(selected)}
                  onClose={() => setSelectedId(null)}
                  seatedIn={seatedIn(selected.id)}
                />
              </CardContent>
            </Card>
          )}
          <WaitingInbox
            bots={bots}
            nowMs={nowMs}
            seenAt={seenAt}
            feedName={feedName}
            selectedId={selectedId}
            onSelect={select}
          />
          <SmokeBreakCard
            data={smokeBreaks}
            isLoading={smokeQuery.isLoading}
            error={smokeQuery.error?.message ?? null}
            nowMs={nowMs}
            replaying={replayNight !== null}
            onReplay={(night) => setReplayId(night.id)}
            onStopReplay={() => setReplayId(null)}
            preview={!!smokeBreaksPreview}
          />
          <LatestActivity
            bots={bots}
            nowMs={nowMs}
            selectedId={selectedId}
            onSelect={select}
          />
          <AgentsCard nowMs={nowMs} />
        </aside>
      </div>

      {inSheet && (
        <Sheet
          open={!!selected}
          onOpenChange={(open) => {
            if (!open) setSelectedId(null);
          }}
        >
          <SheetContent
            side="bottom"
            className="mx-auto max-h-[85dvh] w-full max-w-2xl overflow-y-auto rounded-t-2xl p-4"
          >
            <SheetHeader className="sr-only">
              <SheetTitle>{selected?.name ?? "Bot"}</SheetTitle>
              <SheetDescription>What this bot is doing</SheetDescription>
            </SheetHeader>
            {selected && (
              <BotDetail
                bot={selected}
                place={placeOf(selected.id)}
                nowMs={nowMs}
                feedName={feedName}
                hiddenByFilter={isHidden(selected)}
                seatedIn={seatedIn(selected.id)}
              />
            )}
          </SheetContent>
        </Sheet>
      )}
    </div>
  );
}
