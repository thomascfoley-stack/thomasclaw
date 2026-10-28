"use client";

import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import { cn } from "~/lib/utils";
import { byNewest, shortTime, type OfficeBot } from "./office-model";

const MAX_ITEMS = 8;

// The newest lines from every bot's activity, newest first.
export function LatestActivity({
  bots,
  nowMs,
  selectedId,
  onSelect,
}: {
  bots: OfficeBot[];
  nowMs: number;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const items = bots
    .flatMap((bot) =>
      bot.recentActivity.map((a) => ({
        botId: bot.id,
        botName: bot.name,
        text: a.text,
        at: a.at,
      })),
    )
    .sort(byNewest((x) => x.at))
    .slice(0, MAX_ITEMS);

  return (
    <Card className="gap-3 py-4">
      <CardHeader className="flex flex-row items-center justify-between px-4">
        <CardTitle className="flex items-center gap-2 text-sm tracking-wide uppercase">
          <span className="relative flex size-2">
            <span className="bg-chart-2 absolute inline-flex size-full animate-ping rounded-full opacity-60" />
            <span className="bg-chart-2 relative inline-flex size-2 rounded-full" />
          </span>
          Latest
        </CardTitle>
      </CardHeader>
      <CardContent className="px-4">
        {items.length === 0 ? (
          <p className="text-muted-foreground text-sm">Nothing yet.</p>
        ) : (
          <ol className="flex flex-col">
            {items.map((a, i) => (
              <li key={`${a.botId}-${i}`}>
                <button
                  type="button"
                  onClick={() => onSelect(a.botId)}
                  className={cn(
                    "hover:bg-muted/60 -mx-2 flex w-[calc(100%+1rem)] cursor-pointer gap-3 rounded-md px-2 py-1.5 text-left",
                    a.botId === selectedId && "bg-muted/60",
                  )}
                >
                  <span className="text-muted-foreground w-14 shrink-0 pt-px font-mono text-[11px] tabular-nums">
                    {shortTime(a.at, nowMs) || "—"}
                  </span>
                  <span className="min-w-0 text-sm leading-snug">
                    <span className="font-medium">{a.botName}</span>{" "}
                    <span className="text-muted-foreground line-clamp-2">
                      {a.text}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}
