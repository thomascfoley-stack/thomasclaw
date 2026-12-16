"use client";

import { useEffect, useRef, useState } from "react";
import { trpc, type RouterOutputs } from "~/clients/trpc";
import dayjs from "~/lib/dayjs";
import { Card, CardContent } from "~/components/ui/card";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "~/components/ui/sheet";
import { BotDetail } from "./bot-detail";
import { FreeTimeButton } from "./free-time-button";
import { OfficeFilters } from "./office-filters";
import { OfficeShell } from "./office-shell";
import { OfficeWorld } from "./office-world";
import { useBelowLg } from "./use-below-lg";
import { REFRESH_MS, type BotStatus, type Place } from "./office-model";
import { SmokeBreakCard } from "./smoke-break-card";
import { SpaceGraphCard } from "./space-graph-card";
import { SpaceHeader } from "./space-header";
import { SpaceLogCard } from "./space-log-card";
import { SpaceMembersCard } from "./space-members-card";
import { SpaceMemoryCard } from "./space-memory-card";
import { SpaceRoster } from "./space-roster";
import { SpaceSwitcher } from "./space-switcher";
import { WaitingInbox } from "./waiting-inbox";

export type SpaceData = RouterOutputs["office"]["spaces"]["getOffice"];
type SpaceBot = SpaceData["bots"][number];

const FREE_TIME_HOURS = { from: 4, until: 6 };
// The map keeps this much clear at the top for the header floating on it.
const HEADER_INSET = 100;

// A space's building: every member's seated bots in their owner's corner,
// your own inbox, the shared memory, the members, the log and the graph.
export function SpaceScene({ data }: { data: SpaceData }) {
  const inSheet = useBelowLg();
  const { space, members, bots } = data;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [team, setTeam] = useState("all");
  const [status] = useState<BotStatus | "all">("all");
  const [nowMs, setNowMs] = useState(() => dayjs().valueOf());
  const [places, setPlaces] = useState<Map<string, Place>>(() => new Map());
  const [replayId, setReplayId] = useState<string | null>(null);
  const detailRef = useRef<HTMLDivElement>(null);
  const smokeQuery = trpc.office.spaces.getSmokeBreaks.useQuery(
    { spaceId: space.id },
    {
      refetchInterval: (query) =>
        query.state.data?.breaks[0]?.status === "running" ? 4_000 : 30_000,
    },
  );
  const smokeBreaks = smokeQuery.data;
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

  useEffect(() => {
    const clock = window.setInterval(
      () => setNowMs(dayjs().valueOf()),
      REFRESH_MS,
    );
    return () => window.clearInterval(clock);
  }, []);

  const mine = bots.filter((b) => b.owner.mine);
  const waitingCount = mine.reduce((n, b) => n + b.waitingOn.length, 0);
  useEffect(() => {
    const title = waitingCount
      ? `(${waitingCount}) ${space.name} · Bot Office · Claw`
      : `${space.name} · Bot Office · Claw`;
    document.title = title;
    const again = window.setTimeout(() => {
      document.title = title;
    }, 1500);
    return () => window.clearTimeout(again);
  }, [waitingCount, nowMs, space.name]);

  const isHidden = (bot: { team: string; status: BotStatus }) =>
    (team !== "all" && bot.team !== team) ||
    (status !== "all" && bot.status !== status);
  const teams = [...new Set(bots.map((b) => b.team))];
  const selected: SpaceBot | null =
    bots.find((b) => b.id === selectedId) ?? null;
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

  const detail = (bot: SpaceBot, onClose?: () => void) => (
    <BotDetail
      bot={bot}
      place={placeOf(bot.id)}
      nowMs={nowMs}
      feedName={bot.via}
      hiddenByFilter={isHidden(bot)}
      onClose={onClose}
      space={{
        id: space.id,
        name: space.name,
        botId: bot.botId,
        owner: bot.owner,
        via: bot.via,
        shared: bot.shared,
        headline: bot.headline,
      }}
    />
  );

  return (
    <>
      <title>
        {waitingCount
          ? `(${waitingCount}) ${space.name} · Bot Office · Claw`
          : `${space.name} · Bot Office · Claw`}
      </title>
      <OfficeShell
        badge={waitingCount}
        openFor={inSheet ? null : selectedId}
        onFold={() => setSelectedId(null)}
        header={
          <>
            <SpaceSwitcher current={space.id} />
            <SpaceHeader name={space.name} members={members} bots={bots} />
            <OfficeFilters
              bots={bots}
              teams={teams}
              team={team}
              status={status}
              onTeam={setTeam}
            />
            {bots.length === 0 && (
              <p className="bg-card/95 text-muted-foreground rounded-xl border px-3 py-2 text-sm shadow-lg backdrop-blur">
                Nobody has seated a bot here yet. Open one of yours in My office
                and flip Seat in {space.name}.
              </p>
            )}
          </>
        }
        map={
          <OfficeWorld
            bots={bots}
            places={places}
            selectedId={selectedId}
            onSelect={select}
            onDeselect={() => setSelectedId(null)}
            isHidden={isHidden}
            onPlaces={setPlaces}
            insetTop={inSheet ? 0 : HEADER_INSET}
            freeTime={freeTime}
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
              (liveNight !== null || space.role === "owner") && (
                <FreeTimeButton live={liveNight !== null} spaceId={space.id} />
              )
            }
          />
        }
        panel={
          <>
            {!inSheet && selected && (
              <Card ref={detailRef} className="py-4" aria-label="Selected bot">
                <CardContent className="px-4">
                  {detail(selected, () => setSelectedId(null))}
                </CardContent>
              </Card>
            )}
            <WaitingInbox
              bots={mine}
              nowMs={nowMs}
              seenAt={null}
              feedName={null}
              selectedId={selectedId}
              onSelect={select}
            />
            <SpaceRoster
              members={members}
              bots={bots}
              nowMs={nowMs}
              selectedId={selectedId}
              onSelect={select}
            />
            <SpaceMemoryCard
              spaceId={space.id}
              spaceName={space.name}
              role={space.role}
              nowMs={nowMs}
            />
            <SmokeBreakCard
              data={smokeBreaks}
              isLoading={smokeQuery.isLoading}
              error={smokeQuery.error?.message ?? null}
              nowMs={nowMs}
              replaying={replayNight !== null}
              onReplay={(night) => setReplayId(night.id)}
              onStopReplay={() => setReplayId(null)}
              space={space}
            />
            <SpaceMembersCard
              spaceId={space.id}
              spaceName={space.name}
              nowMs={nowMs}
            />
            {space.graph && <SpaceGraphCard spaceId={space.id} />}
            <SpaceLogCard spaceId={space.id} nowMs={nowMs} />
          </>
        }
      />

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
            {selected && detail(selected)}
          </SheetContent>
        </Sheet>
      )}
    </>
  );
}
