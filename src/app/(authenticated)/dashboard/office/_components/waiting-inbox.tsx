"use client";

import { Badge } from "~/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import { cn } from "~/lib/utils";
import { byNewest, stamp, type OfficeBot } from "./office-model";

export function WaitingInbox({
  bots,
  selectedId,
  onSelect,
}: {
  bots: OfficeBot[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const items = bots
    .flatMap((bot) =>
      bot.waitingOn.map((w) => ({
        botId: bot.id,
        botName: bot.name,
        team: bot.team,
        item: w.item,
        since: w.since,
      })),
    )
    .sort(byNewest((x) => x.since));

  return (
    <Card className="gap-3 py-4">
      <CardHeader className="flex flex-row items-center justify-between px-4">
        <CardTitle className="text-sm tracking-wide uppercase">
          Waiting on you
        </CardTitle>
        <Badge variant="secondary" className="font-mono">
          {items.length}
        </Badge>
      </CardHeader>
      <CardContent className="px-4">
        {items.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            Nothing is waiting on you.
          </p>
        ) : (
          <ul className="flex max-h-[560px] flex-col gap-1.5 overflow-y-auto">
            {items.map((it, i) => (
              <li key={`${it.botId}-${i}`}>
                <button
                  type="button"
                  onClick={() => onSelect(it.botId)}
                  className={cn(
                    "hover:bg-muted w-full cursor-pointer rounded-lg border px-2.5 py-2 text-left transition-colors",
                    it.botId === selectedId
                      ? "border-ring bg-primary/10"
                      : "bg-muted/40 border-transparent",
                  )}
                >
                  <div className="text-muted-foreground flex justify-between gap-2 text-[11.5px]">
                    <span className="min-w-0 truncate">
                      <strong className="text-foreground">{it.botName}</strong>{" "}
                      {it.team}
                    </span>
                    <span className="shrink-0 whitespace-nowrap">
                      {stamp(it.since)}
                    </span>
                  </div>
                  <div className="mt-0.5 text-sm leading-snug">{it.item}</div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
