"use client";

import { useEffect, useRef, useState } from "react";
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
import { BotDetail } from "./bot-detail";
import { FeedCard } from "./feed-card";
import { OfficeFilters } from "./office-filters";
import { OfficeStats } from "./office-stats";
import { OfficeWorld } from "./office-world";
import { WaitingInbox } from "./waiting-inbox";
import {
  REFRESH_MS,
  type BotStatus,
  type OfficeBot,
  type OfficeData,
  type Place,
} from "./office-model";

const GUIDE: [string, string][] = [
  ["Desk, typing", "working on something now"],
  ["Hand up, blue bubble", "waiting on you"],
  ["Red bubble", "blocked on an error"],
  ["Kitchen, lounge, yard", "idle, taking a break"],
  ["Nap room", "idle over an hour"],
  ["Tennis court", "the two idle longest"],
  ["Cabinet", "a scheduled task; open drawer = running"],
  ["Rack", "a connected source; lights chase while syncing"],
];

export function OfficeScene({ data }: { data: OfficeData }) {
  const isMobile = useIsMobile();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [team, setTeam] = useState("all");
  const [status, setStatus] = useState<BotStatus | "all">("all");
  const [nowMs, setNowMs] = useState(() => dayjs().valueOf());
  const [places, setPlaces] = useState<Map<string, Place>>(() => new Map());
  const detailRef = useRef<HTMLDivElement>(null);
  const { bots, feed } = data;

  useEffect(() => {
    const clock = window.setInterval(
      () => setNowMs(dayjs().valueOf()),
      REFRESH_MS,
    );
    return () => window.clearInterval(clock);
  }, []);

  const isHidden = (bot: OfficeBot) =>
    (team !== "all" && bot.team !== team) ||
    (status !== "all" && bot.status !== status);
  const teams = [...new Set(bots.map((b) => b.team))];
  const selected = bots.find((b) => b.id === selectedId) ?? null;
  const feedName = feed?.name ?? null;
  const placeOf = (id: string): Place => places.get(id) ?? "desk";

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

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-4 p-3 md:p-5">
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
      />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start">
        <div className="min-w-0">
          {bots.length === 0 && (
            <p className="text-muted-foreground mb-2 text-sm">
              Nobody is in the office yet. Start a{" "}
              <Link href="/dashboard" className="underline">
                chat
              </Link>
              , add a scheduled task, or connect Grok Bot.
            </p>
          )}
          <OfficeWorld
            bots={bots}
            selectedId={selectedId}
            onSelect={select}
            isHidden={isHidden}
            onPlaces={setPlaces}
          />
        </div>

        <aside className="flex min-w-0 flex-col gap-4 lg:sticky lg:top-4 lg:max-h-[calc(100dvh-6rem)] lg:overflow-y-auto">
          {!isMobile && (
            <Card ref={detailRef} className="py-4" aria-label="Selected bot">
              <CardContent className="px-4">
                {selected ? (
                  <BotDetail
                    bot={selected}
                    place={placeOf(selected.id)}
                    nowMs={nowMs}
                    feedName={feedName}
                    hiddenByFilter={isHidden(selected)}
                    onClose={() => setSelectedId(null)}
                  />
                ) : (
                  <div>
                    <h2 className="font-heading text-base font-semibold">
                      Reading the floor
                    </h2>
                    <p className="text-muted-foreground mt-1 text-xs">
                      Click anyone to see what they&apos;re on and what they
                      need from you.
                    </p>
                    <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-xs">
                      {GUIDE.map(([what, means]) => (
                        <div key={what} className="contents">
                          <dt className="font-medium whitespace-nowrap">
                            {what}
                          </dt>
                          <dd className="text-muted-foreground">{means}</dd>
                        </div>
                      ))}
                    </dl>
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
