"use client";

import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "~/components/ui/sheet";
import { hashString } from "./office-model";
import type { SmokeBreakNight } from "./smoke-break-card";

const ROUND_LABEL: Record<number, string> = {
  1: "Round 1 · pitches",
  2: "Round 2 · the argument",
  3: "Round 3 · who bets on what",
};

function speakerColor(name: string): string {
  const hue = hashString(name) % 360;
  return `hsl(${hue} 60% 55%)`;
}

// The whole conversation from one night, round by round.
export function SmokeBreakThread({
  night,
  open,
  onOpenChange,
}: {
  night: SmokeBreakNight | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const rounds = [1, 2, 3].map((round) => ({
    round,
    lines: (night?.transcript ?? []).filter((l) => l.round === round),
  }));
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
        <SheetHeader>
          <SheetTitle className="font-heading">
            Smoke break, {night?.dayKey ?? ""}
          </SheetTitle>
          <SheetDescription>
            {night
              ? `${night.participants.map((p) => p.name).join(", ")} · ${night.transcript.length} turns`
              : "Nothing yet."}
          </SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-6 px-4 pb-6">
          {rounds.map(({ round, lines }) => (
            <section key={round}>
              <h3 className="text-muted-foreground mb-2 text-[11px] font-medium tracking-wider uppercase">
                {ROUND_LABEL[round]}
              </h3>
              {lines.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                  Nobody got to this round.
                </p>
              ) : (
                <ol className="flex flex-col gap-3">
                  {lines.map((line, i) => (
                    <li key={`${round}-${i}`} className="flex gap-2.5">
                      <span
                        aria-hidden
                        className="mt-1.5 size-2.5 shrink-0 rounded-full"
                        style={{ background: speakerColor(line.speaker) }}
                      />
                      <div className="min-w-0">
                        <div className="text-sm font-semibold">
                          {line.speaker}
                        </div>
                        <div className="text-sm leading-snug">{line.text}</div>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          ))}
        </div>
      </SheetContent>
    </Sheet>
  );
}
