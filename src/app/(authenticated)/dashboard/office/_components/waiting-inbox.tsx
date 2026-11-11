"use client";

import { Badge } from "~/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import { cn } from "~/lib/utils";
import { BotActions } from "./bot-actions";
import { BotFace } from "./bot-face";
import { FlagDoneButton } from "./flag-done-button";
import {
  byNewest,
  msOf,
  relative,
  stamp,
  type OfficeBot,
} from "./office-model";

// Everything waiting on the user, newest first. Items that arrived since
// the last visit are marked, and app bots can be acted on from the row;
// something an agent flagged can be marked done right there.
export function WaitingInbox({
  bots,
  nowMs,
  seenAt,
  feedName,
  selectedId,
  onSelect,
}: {
  bots: OfficeBot[];
  nowMs: number;
  seenAt: number | null;
  feedName: string | null;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  // Keyed by what the ask is, so a new one landing on top doesn't re-key
  // (and re-animate) the rows under it; the count only splits exact twins.
  const seen = new Map<string, number>();
  const items = bots
    .flatMap((bot) =>
      bot.waitingOn.map((w) => {
        const base = `${bot.id}:${w.since ?? ""}:${w.item}`;
        const twin = seen.get(base) ?? 0;
        seen.set(base, twin + 1);
        return {
          key: twin ? `${base}:${twin}` : base,
          bot,
          item: w.item,
          detail: w.detail ?? null,
          flagId: w.flagId ?? null,
          since: w.since,
          fresh: seenAt !== null && (msOf(w.since) ?? 0) > seenAt,
        };
      }),
    )
    .sort(byNewest((x) => x.since));
  const freshCount = items.filter((x) => x.fresh).length;

  return (
    <Card className="gap-3 py-4">
      <CardHeader className="flex flex-row items-center justify-between px-4">
        <CardTitle className="text-sm tracking-wide uppercase">
          Waiting on you
        </CardTitle>
        <div className="flex items-center gap-1.5">
          {freshCount > 0 && (
            <Badge className="font-mono">{freshCount} new</Badge>
          )}
          <Badge variant="secondary" className="font-mono">
            {items.length}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="px-4">
        {items.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            Nothing is waiting on you. Enjoy it.
          </p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {items.map((it) => {
              const selected = it.bot.id === selectedId;
              return (
                <li
                  key={it.key}
                  className={cn(
                    "rounded-lg border transition-colors",
                    selected
                      ? "border-ring bg-primary/10"
                      : it.fresh
                        ? "border-primary/40 bg-primary/10"
                        : "bg-muted/40 border-transparent",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => onSelect(it.bot.id)}
                    className="hover:bg-muted/60 w-full cursor-pointer rounded-lg px-2.5 pt-2 pb-1.5 text-left"
                  >
                    <div className="text-muted-foreground flex items-center justify-between gap-2 text-[11.5px]">
                      <span className="flex min-w-0 items-center gap-1.5">
                        {it.fresh && (
                          <span
                            aria-label="New"
                            className="bg-primary size-1.5 shrink-0 rounded-full motion-safe:animate-pulse"
                          />
                        )}
                        <BotFace bot={it.bot} size={18} />
                        <strong className="text-foreground truncate">
                          {it.bot.name}
                        </strong>
                        <span className="truncate">{it.bot.team}</span>
                      </span>
                      <span
                        className="shrink-0 whitespace-nowrap"
                        title={stamp(it.since)}
                      >
                        {relative(it.since, nowMs) || stamp(it.since)}
                      </span>
                    </div>
                    <div className="mt-0.5 text-sm leading-snug break-words">
                      {it.item}
                    </div>
                    {it.detail && (
                      <div className="text-muted-foreground mt-0.5 line-clamp-3 text-xs leading-snug break-words">
                        {it.detail}
                      </div>
                    )}
                  </button>
                  {(it.bot.action ?? it.flagId) && (
                    <div className="flex flex-wrap justify-end gap-1.5 px-2 pb-2">
                      {it.flagId && (
                        <FlagDoneButton flagId={it.flagId} compact />
                      )}
                      {it.bot.action && (
                        <BotActions bot={it.bot} feedName={feedName} compact />
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
