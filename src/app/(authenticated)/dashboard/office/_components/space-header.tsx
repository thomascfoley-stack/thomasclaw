"use client";

import { Users } from "lucide-react";
import { Badge } from "~/components/ui/badge";
import type { OfficeBot } from "./office-model";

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
  const working = bots.filter((b) => b.status === "working").length;
  return (
    <header className="bg-card/95 flex flex-col gap-1 rounded-xl border px-3 py-2 shadow-lg backdrop-blur lg:max-w-xl">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="font-heading text-base leading-tight font-semibold tracking-tight">
          {name}
        </h1>
        <Badge variant="outline" className="gap-1.5">
          <Users className="size-3.5" />
          {members.map((m) => (m.mine ? "you" : m.name)).join(", ")}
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
