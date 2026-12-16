"use client";

import { Users } from "lucide-react";
import { Badge } from "~/components/ui/badge";
import type { OfficeBot } from "./office-model";

const NAMES = 4;

// The space's header, slim enough to float over the map: its name, who's
// in it, how many bots are seated.
export function SpaceHeader({
  name,
  members,
  bots,
}: {
  name: string;
  members: { userId: string; name: string; mine: boolean }[];
  bots: OfficeBot[];
}) {
  // A few by name; the members' card has everybody.
  const names = members.map((m) => (m.mine ? "you" : m.name));
  const who =
    names.length > NAMES
      ? `${names.slice(0, NAMES - 1).join(", ")} and ${names.length - NAMES + 1} more`
      : names.join(", ");
  const working = bots.filter((b) => b.status === "working").length;
  return (
    <header className="bg-card/95 flex flex-col gap-1 rounded-xl border px-3 py-2 shadow-lg backdrop-blur lg:max-w-xl">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="font-heading min-w-0 text-base leading-tight font-semibold tracking-tight wrap-anywhere">
          {name}
        </h1>
        <Badge
          variant="outline"
          className="max-w-full min-w-0 shrink gap-1.5 whitespace-normal"
        >
          <Users className="size-3.5 shrink-0" />
          <span className="line-clamp-2 wrap-anywhere">{who}</span>
        </Badge>
      </div>
      <p className="text-muted-foreground text-xs">
        A shared brain: {bots.length} {bots.length === 1 ? "bot" : "bots"}{" "}
        seated by {members.length} {members.length === 1 ? "person" : "people"}
        {working ? `, ${working} working now` : ""}. Each bot stays its
        owner&apos;s; only they can run it. Everything shared here says who it
        came from.
      </p>
    </header>
  );
}
