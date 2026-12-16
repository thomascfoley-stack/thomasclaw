"use client";

import { X } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import { BotActions } from "./bot-actions";
import { BotFace } from "./bot-face";
import { drawFixturePortrait } from "./fixtures";
import { FlagDoneButton } from "./flag-done-button";
import { HeartbeatLine } from "./heartbeat-line";
import { SeatControls } from "./seat-controls";
import { PixelCanvas } from "./pixel-canvas";
import { drawStaffPortrait, staffLook } from "./staff-sprites";
import { StatusDot } from "./status-dot";
import {
  byNewest,
  relative,
  roomTheme,
  stamp,
  STATUS_LONG,
  WHERE,
  type OfficeBot,
  type Place,
} from "./office-model";

// App bots that can sit in a space get the seat controls; the ones that
// can't (the user's agents, sources, the models) get the
// reason.
function SeatSection({ bot, spaceId }: { bot: OfficeBot; spaceId?: string }) {
  const spaces = trpc.office.spaces.list.useQuery(undefined, {
    staleTime: 30_000,
  });
  const any = (spaces.data ?? []).some((s) => !spaceId || s.id === spaceId);
  if (!any) return null;
  return (
    <Section title="Spaces">
      <SeatControls bot={bot} spaceId={spaceId} />
    </Section>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section>
      <h3 className="text-muted-foreground mb-1.5 text-[11px] font-medium">
        {title}
      </h3>
      {children}
    </section>
  );
}

export type SpaceSeatInfo = {
  // On a space's floor `bot.id` also says whose it is; the seat is kept under
  // this one.
  botId: string;
  owner: { name: string; mine: boolean };
  via: string;
  shared: boolean;
  headline: string | null;
};

export function BotDetail({
  bot,
  place,
  nowMs,
  feedName,
  hiddenByFilter,
  onClose,
  seatedIn = [],
  space = null,
}: {
  bot: OfficeBot;
  place: Place;
  nowMs: number;
  feedName: string | null;
  hiddenByFilter: boolean;
  onClose?: () => void;
  // Spaces this bot (one of the viewer's own) sits in: the plaques.
  seatedIn?: { spaceId: string; spaceName: string; shareWork: boolean }[];
  // Set on a space's floor: whose bot this is and what it shows.
  space?: ({ id: string; name: string } & SpaceSeatInfo) | null;
}) {
  const theme = roomTheme(bot.team);
  const lastActive = relative(bot.lastActiveAt, nowMs);
  const waits = [...bot.waitingOn].sort(byNewest((w) => w.since));
  const activity = [...bot.recentActivity].sort(byNewest((a) => a.at));
  const kindLabel =
    bot.kind === "schedule"
      ? "Scheduled task"
      : bot.kind === "source"
        ? "Source"
        : bot.source === "feed"
          ? (feedName ?? "Outside bot")
          : bot.look
            ? "Your agent"
            : "Agent";
  // Only the bot's owner can clear what it flagged.
  const canResolve = !space || space.owner.mine;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start gap-3">
        <div
          className={cn(
            "flex size-[72px] shrink-0 justify-center overflow-hidden rounded-xl",
            bot.look ? "items-center" : "items-end",
          )}
          style={{ background: theme.floor }}
        >
          {bot.look ? (
            <BotFace bot={bot} size={50} />
          ) : (
            <PixelCanvas
              width={96}
              height={120}
              draw={(ctx, t) => {
                if (bot.kind === "schedule" || bot.kind === "source") {
                  drawFixturePortrait(
                    ctx,
                    bot.kind === "schedule" ? "cabinet" : "rack",
                    bot,
                    t,
                  );
                } else {
                  drawStaffPortrait(
                    ctx,
                    staffLook(bot.name),
                    t,
                    place === "away",
                  );
                }
              }}
              className="h-[72px] w-[58px]"
            />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <h2 className="font-heading text-lg leading-tight font-semibold break-words">
              {bot.name}
            </h2>
            {onClose && (
              <Button
                variant="ghost"
                size="icon"
                className="-mt-1 -mr-1 size-8 shrink-0"
                onClick={onClose}
                aria-label="Close"
              >
                <X className="size-4" />
              </Button>
            )}
          </div>
          {bot.role && (
            <p className="text-muted-foreground mt-0.5 text-xs leading-snug">
              {bot.role}
            </p>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <Badge variant="outline" className="gap-1.5">
              <StatusDot status={bot.status} />
              {STATUS_LONG[bot.status]}
            </Badge>
            <Badge variant="secondary" className="gap-1.5">
              <span
                aria-hidden
                className="size-2 rounded-full"
                style={{ background: theme.accent }}
              />
              {bot.team}
            </Badge>
            <Badge variant="secondary">{kindLabel}</Badge>
            {seatedIn.map((s) => (
              <Badge
                key={s.spaceId}
                variant="outline"
                className="border-chart-4/60 gap-1"
              >
                <span
                  aria-hidden
                  className="bg-chart-4 inline-block h-2.5 w-1.5 rounded-[1px]"
                />
                {s.spaceName}
                {s.shareWork ? " · sharing" : ""}
              </Badge>
            ))}
            {space && (
              <Badge variant="outline" className="border-chart-4/60 gap-1">
                {space.owner.mine ? "Yours" : `${space.owner.name}'s`} · via{" "}
                {space.via}
                {space.shared ? " · sharing work" : ""}
              </Badge>
            )}
          </div>
        </div>
      </div>

      {space && !space.owner.mine ? (
        <p className="text-muted-foreground text-xs">
          {space.owner.name} owns this bot and is the only one who can run,
          pause or chat with it.{" "}
          {space.shared
            ? "They share its work with the space."
            : "They show its name, status and a headline; its work stays in their office."}
        </p>
      ) : (
        <BotActions bot={bot} feedName={feedName} />
      )}

      {(!space || space.owner.mine) && (
        <SeatSection
          bot={space ? { ...bot, id: space.botId } : bot}
          spaceId={space?.id}
        />
      )}

      {bot.heartbeat !== undefined && (
        <HeartbeatLine heartbeat={bot.heartbeat} nowMs={nowMs} />
      )}

      <Section title="Right now">
        <p className="bg-muted/60 rounded-lg px-3 py-2 text-sm leading-snug">
          {bot.currentTask ?? "Nothing reported."}
        </p>
        <p className="text-muted-foreground mt-1.5 text-xs">
          {WHERE[place]}
          {bot.lastActiveAt
            ? ` · last active ${stamp(bot.lastActiveAt)}${lastActive ? ` (${lastActive})` : ""}`
            : ""}
        </p>
      </Section>

      <Section
        title={`Waiting on you${waits.length ? ` · ${waits.length}` : ""}`}
      >
        {waits.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            Nothing from this one.
          </p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {waits.map((w, i) => (
              <li
                key={w.flagId ?? `${w.since ?? ""}:${w.item}:${i}`}
                className="border-primary bg-primary/10 rounded-lg border-l-2 py-1.5 pr-2 pl-3"
              >
                <div className="text-sm leading-snug break-words">{w.item}</div>
                {w.detail && (
                  <p className="text-muted-foreground mt-0.5 text-xs leading-snug break-words whitespace-pre-wrap">
                    {w.detail}
                  </p>
                )}
                <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-muted-foreground text-[11px]">
                    since {stamp(w.since)}
                  </span>
                  {w.flagId && canResolve && (
                    <FlagDoneButton flagId={w.flagId} />
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Recent activity">
        {activity.length === 0 ? (
          <p className="text-muted-foreground text-sm">No recent activity.</p>
        ) : (
          <ol className="relative ml-1.5 flex flex-col gap-2.5 border-l pl-3.5">
            {activity.map((a, i) => (
              <li key={`${a.at}-${i}`} className="relative">
                <span
                  aria-hidden
                  className="bg-border absolute top-1.5 -left-[19px] size-2 rounded-full ring-2"
                  style={{ ["--tw-ring-color" as string]: "var(--card)" }}
                />
                <div className="text-sm leading-snug break-words">{a.text}</div>
                <div className="text-muted-foreground mt-0.5 text-[11px]">
                  {stamp(a.at)}
                </div>
              </li>
            ))}
          </ol>
        )}
      </Section>

      {hiddenByFilter && (
        <p className="text-muted-foreground text-xs">
          Faded on the map by the current filter.
        </p>
      )}
    </div>
  );
}
