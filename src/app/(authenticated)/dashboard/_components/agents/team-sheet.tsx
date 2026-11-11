"use client";

import { useState } from "react";
import { BarChart3 } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "~/components/ui/sheet";
import { TeamRituals } from "./team-rituals";
import { TeamScorecardRow } from "./team-scorecard-row";
import { TeamSheetSkeleton } from "./team-sheet.skeleton";

interface TeamSheetProps {
  onOpen: (conversationId: string) => void;
}

// The team view from the roster: the standup and weekly review switches,
// and every agent's latest scorecard side by side.
export function TeamSheet({ onOpen }: TeamSheetProps) {
  const [open, setOpen] = useState(false);
  // Loaded with the roster: its first load also schedules the two jobs.
  const { data, isLoading, error, refetch } = trpc.trustclaw.getAgentTeam.useQuery();
  const go = (conversationId: string) => {
    setOpen(false);
    onOpen(conversationId);
  };
  const agents = [...(data?.agents ?? [])].sort(
    (a, b) => (b.latest?.score ?? -1) - (a.latest?.score ?? -1),
  );

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="text-muted-foreground h-7 gap-1 px-2 text-xs"
          aria-label="Team scorecards and rituals"
        >
          <BarChart3 className="size-3.5" />
          Team
        </Button>
      </SheetTrigger>
      <SheetContent side="right" className="w-full gap-0 sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Your team</SheetTitle>
          <SheetDescription>
            The morning standup, the weekly review, and how each agent did.
          </SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-4 pb-6">
          {error ? (
            <div className="text-sm">
              <p className="text-muted-foreground">Couldn&apos;t load your team.</p>
              <button
                type="button"
                onClick={() => void refetch()}
                className="text-primary mt-1 hover:underline"
              >
                Try again
              </button>
            </div>
          ) : isLoading || !data ? (
            <TeamSheetSkeleton />
          ) : (
            <>
              <TeamRituals team={data} onOpenRoom={go} />
              <section className="space-y-1">
                <h3 className="text-muted-foreground text-xs font-medium">
                  Scorecards
                </h3>
                <p className="text-muted-foreground text-xs">
                  Score is run reliability and how rarely you had to correct
                  or redo the agent&apos;s work, out of 100. Bars show recent
                  weeks.
                </p>
                <ul className="-mx-2">
                  {agents.map((agent) => (
                    <TeamScorecardRow
                      key={agent.id}
                      agent={agent}
                      weekKeys={data.weekKeys}
                      onOpen={go}
                    />
                  ))}
                </ul>
              </section>
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
