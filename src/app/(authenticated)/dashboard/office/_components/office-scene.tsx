"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import dayjs from "~/lib/dayjs";
import { useIsMobile } from "~/lib/use-is-mobile";
import { Card, CardContent } from "~/components/ui/card";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "~/components/ui/sheet";
import { ActivityTicker } from "./activity-ticker";
import { prefersReducedMotion } from "./animation-loop";
import { BackyardScene } from "./backyard-scene";
import { BathroomScene } from "./bathroom-scene";
import { BotDetail } from "./bot-detail";
import { FeedCard } from "./feed-card";
import { NapRoom } from "./nap-room";
import { OfficeFilters } from "./office-filters";
import { OfficeLobby } from "./office-lobby";
import { OfficeStats } from "./office-stats";
import { OfficeWalker, type Walk } from "./office-walker";
import { TeamRoom } from "./team-room";
import { WaitingInbox } from "./waiting-inbox";
import {
  BREAK_MS,
  computePlacement,
  REFRESH_MS,
  type BotStatus,
  type OfficeBot,
  type OfficeData,
  type Place,
} from "./office-model";

const WIDE_ROOM = 6;

function spotKey(place: Place, id: string): string {
  return place === "desk" ? `desk:${id}` : place;
}

export function OfficeScene({ data }: { data: OfficeData }) {
  const isMobile = useIsMobile();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [team, setTeam] = useState("all");
  const [status, setStatus] = useState<BotStatus | "all">("all");
  const [nowMs, setNowMs] = useState(() => dayjs().valueOf());
  const [beat, setBeat] = useState(0);
  const [walks, setWalks] = useState<Walk[]>([]);
  const floorRef = useRef<HTMLDivElement>(null);
  const detailRef = useRef<HTMLDivElement>(null);
  const spots = useRef(new Map<string, HTMLElement>());
  const spotRefs = useRef(new Map<string, (el: HTMLElement | null) => void>());
  const { bots, feed } = data;

  useEffect(() => {
    const clock = window.setInterval(
      () => setNowMs(dayjs().valueOf()),
      REFRESH_MS,
    );
    const breaks = window.setInterval(() => setBeat((b) => b + 1), BREAK_MS);
    return () => {
      window.clearInterval(clock);
      window.clearInterval(breaks);
    };
  }, []);

  const placement = useMemo(
    () => computePlacement(bots, nowMs, beat),
    [bots, nowMs, beat],
  );
  const previous = useRef(placement);
  useEffect(() => {
    const before = previous.current;
    previous.current = placement;
    const root = floorRef.current;
    if (before === placement || !root || prefersReducedMotion()) return;
    const origin = root.getBoundingClientRect();
    const moves: Walk[] = [];
    placement.forEach((to, id) => {
      const from = before.get(id);
      if (!from || from === to) return;
      const a = spots.current.get(spotKey(from, id))?.getBoundingClientRect();
      const b = spots.current.get(spotKey(to, id))?.getBoundingClientRect();
      if (!a?.width || !b?.width) return;
      moves.push({
        id,
        sx: a.left - origin.left + a.width / 2,
        sy: a.top - origin.top + a.height / 2,
        ex: b.left - origin.left + b.width / 2,
        ey: b.top - origin.top + b.height / 2,
      });
    });
    if (moves.length) {
      setWalks((current) => [
        ...current.filter((w) => !moves.some((m) => m.id === w.id)),
        ...moves,
      ]);
    }
  }, [placement]);

  const finishWalk = useCallback((id: string) => {
    setWalks((current) => current.filter((w) => w.id !== id));
  }, []);

  const spotRef = useCallback((key: string) => {
    let ref = spotRefs.current.get(key);
    if (!ref) {
      ref = (el: HTMLElement | null) => {
        if (el) spots.current.set(key, el);
        else spots.current.delete(key);
      };
      spotRefs.current.set(key, ref);
    }
    return ref;
  }, []);

  const walking = new Set(walks.map((w) => w.id));
  const placeOf = (id: string): Place | "walk" =>
    walking.has(id) ? "walk" : (placement.get(id) ?? "desk");
  const isHidden = (bot: OfficeBot) =>
    (team !== "all" && bot.team !== team) ||
    (status !== "all" && bot.status !== status);

  const teams = [...new Set(bots.map((b) => b.team))];
  const groups = teams.map((t) => ({
    team: t,
    bots: bots.filter((b) => b.team === t),
  }));
  const visibleGroups = groups.filter((g) => team === "all" || g.team === team);
  const small = visibleGroups.filter((g) => g.bots.length < WIDE_ROOM);
  const oddTeam = small.length % 2 === 1 ? small[small.length - 1]?.team : null;

  const inPlace = (place: Place) => bots.filter((b) => placeOf(b.id) === place);
  const shown = (bot: OfficeBot | undefined) =>
    bot && !isHidden(bot) ? bot : null;
  const selected = bots.find((b) => b.id === selectedId) ?? null;
  const feedName = feed?.name ?? null;

  const select = (id: string) => {
    setSelectedId(id);
    if (isMobile) return;
    window.setTimeout(() => {
      const el = detailRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      if (r.top > window.innerHeight - 80 || r.bottom < 0) {
        el.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }, 30);
  };

  const detail = selected ? (
    <BotDetail
      bot={selected}
      place={placeOf(selected.id)}
      nowMs={nowMs}
      feedName={feedName}
      hiddenByFilter={isHidden(selected)}
      onClose={() => setSelectedId(null)}
    />
  ) : null;

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-3 p-3 md:p-4">
      <OfficeStats
        data={data}
        nowMs={nowMs}
        status={status}
        onStatus={setStatus}
      />
      <OfficeFilters
        bots={bots}
        teams={teams}
        team={team}
        status={status}
        onTeam={setTeam}
        onStatus={setStatus}
      />

      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start">
        <div
          ref={floorRef}
          className="relative flex min-w-0 flex-col gap-2.5 overflow-hidden rounded-2xl p-2"
          style={{ background: "#0c0b0a" }}
        >
          <OfficeLobby nowMs={nowMs} />
          {bots.length === 0 && (
            <p className="m-2.5 text-sm" style={{ color: "#a89b8c" }}>
              No agents on the floor yet. Start a{" "}
              <Link href="/dashboard" className="underline">
                chat
              </Link>
              , add a scheduled task, or connect Grok Bot.
            </p>
          )}
          <div
            role="region"
            aria-label="Office floor"
            className="grid grid-cols-1 gap-2.5 md:grid-cols-2"
          >
            {visibleGroups.map((g) => (
              <TeamRoom
                key={g.team}
                team={g.team}
                bots={g.bots}
                sourceLabel={
                  g.bots[0]?.source === "feed"
                    ? (feedName ?? "Feed")
                    : "This app"
                }
                wide={g.bots.length >= WIDE_ROOM || g.team === oddTeam}
                placeOf={placeOf}
                isHidden={isHidden}
                selectedId={selectedId}
                onSelect={select}
                spotRef={spotRef}
              />
            ))}
          </div>
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
            <NapRoom
              nappers={inPlace("nap")}
              isHidden={isHidden}
              selectedId={selectedId}
              onSelect={select}
              spotRef={spotRef("nap")}
            />
            <BathroomScene
              bot={shown(inPlace("bath")[0])}
              selectedId={selectedId}
              onSelect={select}
              spotRef={spotRef("bath")}
            />
          </div>
          <BackyardScene
            bench={shown(inPlace("yard")[0])}
            left={shown(inPlace("court-left")[0])}
            right={shown(inPlace("court-right")[0])}
            selectedId={selectedId}
            onSelect={select}
            spotRef={spotRef}
          />
          {walks.map((walk) => {
            const bot = bots.find((b) => b.id === walk.id);
            return bot ? (
              <OfficeWalker
                key={walk.id}
                walk={walk}
                bot={bot}
                onDone={finishWalk}
              />
            ) : null;
          })}
        </div>

        <aside className="flex min-w-0 flex-col gap-3 lg:sticky lg:top-3 lg:max-h-[calc(100dvh-5.5rem)] lg:overflow-y-auto">
          {!isMobile && (
            <Card ref={detailRef} className="py-4" aria-label="Selected bot">
              <CardContent className="px-4">
                {detail ?? (
                  <div>
                    <div className="text-muted-foreground text-[11px] tracking-wider uppercase">
                      Desk
                    </div>
                    <p className="mt-1.5 text-sm">
                      Tap a desk, a sleeper, or a player to pull up that bot.
                    </p>
                    <p className="text-muted-foreground mt-1 text-xs">
                      You&apos;ll see its role, current task, last active time,
                      recent activity, anything waiting on you, and what you can
                      do from here.
                    </p>
                  </div>
                )}
              </CardContent>
            </Card>
          )}
          <WaitingInbox bots={bots} selectedId={selectedId} onSelect={select} />
          <FeedCard nowMs={nowMs} />
        </aside>
      </div>

      <ActivityTicker bots={bots} nowMs={nowMs} onSelect={select} />
      <p className="text-muted-foreground px-0.5 text-xs">
        This app&apos;s agents update live. {feedName ?? "A connected platform"}
        &apos;s desks update each time it pushes its status. Chats and scheduled
        tasks take commands here; outside bots take them on their own platform.
      </p>

      {isMobile && (
        <Sheet
          open={!!selected}
          onOpenChange={(open) => {
            if (!open) setSelectedId(null);
          }}
        >
          <SheetContent
            side="bottom"
            className="max-h-[85dvh] overflow-y-auto p-4"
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
              />
            )}
          </SheetContent>
        </Sheet>
      )}
    </div>
  );
}
