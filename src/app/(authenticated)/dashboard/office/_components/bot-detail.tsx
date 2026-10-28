"use client";

import { X } from "lucide-react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { BotActions } from "./bot-actions";
import { drawFixturePortrait } from "./fixtures";
import { PixelCanvas } from "./pixel-canvas";
import { avatarSpec, drawPortrait } from "./sprites";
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

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section>
      <h3 className="text-muted-foreground mb-1.5 text-[11px] font-medium tracking-wider uppercase">
        {title}
      </h3>
      {children}
    </section>
  );
}

export function BotDetail({
  bot,
  place,
  nowMs,
  feedName,
  hiddenByFilter,
  onClose,
}: {
  bot: OfficeBot;
  place: Place;
  nowMs: number;
  feedName: string | null;
  hiddenByFilter: boolean;
  onClose?: () => void;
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
          : "Agent";

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start gap-3">
        <div
          className="flex size-[72px] shrink-0 items-end justify-center overflow-hidden rounded-xl"
          style={{ background: theme.floor }}
        >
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
                drawPortrait(
                  ctx,
                  avatarSpec(bot.name),
                  t,
                  place === "nap",
                  place === "away",
                );
              }
            }}
            className="h-[72px] w-[58px]"
          />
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
          </div>
        </div>
      </div>

      <BotActions bot={bot} feedName={feedName} />

      <Section title="Right now">
        <p className="bg-muted/60 rounded-lg px-3 py-2 text-sm leading-snug">
          {bot.currentTask ?? "Nothing reported."}
        </p>
        <p className="text-muted-foreground mt-1.5 text-xs">
          {WHERE[place]} · last active {stamp(bot.lastActiveAt)}
          {lastActive ? ` (${lastActive})` : ""}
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
                key={`${w.item}-${i}`}
                className="rounded-lg border-l-2 bg-[#8ebfff]/10 py-1.5 pr-2 pl-3"
                style={{ borderColor: "#8ebfff" }}
              >
                <div className="text-sm leading-snug">{w.item}</div>
                <div className="text-muted-foreground mt-0.5 text-[11px]">
                  since {stamp(w.since)}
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
