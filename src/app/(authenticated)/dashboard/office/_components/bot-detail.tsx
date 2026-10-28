"use client";

import { X } from "lucide-react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { BotActions } from "./bot-actions";
import { PixelCanvas } from "./pixel-canvas";
import { avatarSpec, drawPortrait } from "./sprites";
import { StatusDot } from "./status-dot";
import {
  byNewest,
  relative,
  stamp,
  STATUS_LONG,
  WHERE,
  type OfficeBot,
  type Place,
} from "./office-model";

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
  const lastActive = relative(bot.lastActiveAt, nowMs);
  const facts: [string, string][] = [
    ["Where", WHERE[place]],
    ["Current task", bot.currentTask ?? "None reported"],
    [
      "Last active",
      `${stamp(bot.lastActiveAt)}${lastActive ? ` (${lastActive})` : ""}`,
    ],
  ];
  const waits = [...bot.waitingOn].sort(byNewest((w) => w.since));
  const activity = [...bot.recentActivity].sort(byNewest((a) => a.at));

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-start gap-3">
        <PixelCanvas
          width={96}
          height={120}
          draw={(ctx, t) =>
            drawPortrait(
              ctx,
              avatarSpec(bot.name),
              t,
              place === "nap",
              place === "away",
            )
          }
          className="bg-muted h-[90px] w-[72px] shrink-0 rounded-lg"
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <h2 className="text-base leading-tight font-semibold break-words">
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
            <p className="text-muted-foreground mt-0.5 text-xs">{bot.role}</p>
          )}
          <p className="text-muted-foreground mt-0.5 text-xs">
            {bot.team} ·{" "}
            {bot.source === "feed" ? (feedName ?? "Feed") : "This app"}
          </p>
          <Badge variant="outline" className="mt-1.5">
            <StatusDot status={bot.status} />
            {STATUS_LONG[bot.status]}
          </Badge>
        </div>
      </div>

      <BotActions bot={bot} feedName={feedName} />

      {facts.map(([label, value]) => (
        <div key={label}>
          <div className="text-muted-foreground text-[11px] tracking-wider uppercase">
            {label}
          </div>
          <div className="mt-0.5 text-sm leading-snug">{value}</div>
        </div>
      ))}

      <div>
        <div className="text-muted-foreground text-[11px] tracking-wider uppercase">
          Waiting on you
        </div>
        {waits.length === 0 ? (
          <p className="text-muted-foreground mt-0.5 text-sm">
            Nothing from this bot.
          </p>
        ) : (
          <ul className="mt-1 flex flex-col gap-1.5">
            {waits.map((w, i) => (
              <li
                key={`${w.item}-${i}`}
                className="bg-primary/10 rounded-md px-2 py-1.5"
              >
                <div className="text-muted-foreground text-[11px]">
                  {stamp(w.since)}
                </div>
                <div className="text-sm leading-snug">{w.item}</div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div>
        <div className="text-muted-foreground text-[11px] tracking-wider uppercase">
          Recent activity
        </div>
        {activity.length === 0 ? (
          <p className="text-muted-foreground mt-0.5 text-sm">
            No recent activity.
          </p>
        ) : (
          <ul className="mt-1 flex flex-col gap-1.5">
            {activity.map((a, i) => (
              <li
                key={`${a.at}-${i}`}
                className="border-border border-l-2 pl-2"
              >
                <div className="text-muted-foreground text-[11px]">
                  {stamp(a.at)}
                </div>
                <div className="text-sm leading-snug break-words">{a.text}</div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {hiddenByFilter && (
        <p className="text-muted-foreground text-xs">
          This desk is hidden by the current filter.
        </p>
      )}
    </div>
  );
}
