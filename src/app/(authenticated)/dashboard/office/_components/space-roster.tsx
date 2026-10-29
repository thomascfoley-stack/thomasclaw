"use client";

import { Badge } from "~/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import { cn } from "~/lib/utils";
import { StatusDot } from "./status-dot";
import { relative, STATUS_SHORT, type OfficeBot } from "./office-model";

type SpaceBot = OfficeBot & {
  owner: { userId: string; name: string; mine: boolean };
  via: string;
  headline: string | null;
  shared: boolean;
};

// The space as a list: every member with their seated bots, for phones
// and for anyone who wants the roster without walking the map.
export function SpaceRoster({
  members,
  bots,
  nowMs,
  selectedId,
  onSelect,
}: {
  members: { userId: string; name: string; mine: boolean; seated: number }[];
  bots: SpaceBot[];
  nowMs: number;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  return (
    <Card className="gap-3 py-4">
      <CardHeader className="px-4">
        <CardTitle className="text-sm tracking-wide uppercase">
          Who&apos;s here
        </CardTitle>
      </CardHeader>
      <CardContent className="grid gap-3 px-4 md:grid-cols-2">
        {members.map((m) => {
          const mine = bots.filter((b) => b.owner.userId === m.userId);
          return (
            <section key={m.userId} className="min-w-0">
              <h3 className="mb-1.5 flex items-center gap-1.5 text-sm font-medium">
                {m.name}
                {m.mine && (
                  <span className="text-muted-foreground text-xs">(you)</span>
                )}
                <Badge variant="secondary" className="font-mono text-[10px]">
                  {mine.length}
                </Badge>
              </h3>
              {mine.length === 0 ? (
                <p className="text-muted-foreground text-xs">
                  {m.mine
                    ? "Seat a bot from your own office: open it there and flip Seat."
                    : "No bots seated yet."}
                </p>
              ) : (
                <ul className="flex flex-col gap-1">
                  {mine.map((b) => (
                    <li key={b.id}>
                      <button
                        type="button"
                        onClick={() => onSelect(b.id)}
                        className={cn(
                          "hover:bg-muted/60 w-full cursor-pointer rounded-lg border px-2.5 py-2 text-left",
                          selectedId === b.id
                            ? "border-ring bg-primary/10"
                            : "bg-muted/40 border-transparent",
                        )}
                      >
                        <div className="flex items-center gap-1.5 text-sm">
                          <StatusDot status={b.status} />
                          <span className="truncate font-medium">
                            {b.name.split(" · ")[0]}
                          </span>
                          <span className="text-muted-foreground truncate text-xs">
                            via {b.via}
                          </span>
                          {b.shared && (
                            <Badge variant="outline" className="text-[10px]">
                              sharing
                            </Badge>
                          )}
                        </div>
                        <div className="text-muted-foreground mt-0.5 truncate text-xs">
                          {STATUS_SHORT[b.status]}
                          {b.currentTask ? ` · ${b.currentTask}` : ""}
                          {b.lastActiveAt
                            ? ` · ${relative(b.lastActiveAt, nowMs)}`
                            : ""}
                        </div>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </CardContent>
    </Card>
  );
}
