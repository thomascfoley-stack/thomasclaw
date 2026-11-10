"use client";

import {
  Brain,
  Calendar,
  CalendarClock,
  ListChecks,
  Mail,
  MessagesSquare,
  Sparkles,
  type LucideIcon,
} from "lucide-react";

const ICONS: Array<[RegExp, LucideIcon]> = [
  [/scheduled tasks/i, ListChecks],
  [/daily|every|schedule/i, CalendarClock],
  [/remember|memory/i, Brain],
  [/email/i, Mail],
  [/calendar/i, Calendar],
  [/slack/i, MessagesSquare],
];

function iconFor(prompt: string): LucideIcon {
  return ICONS.find(([pattern]) => pattern.test(prompt))?.[1] ?? Sparkles;
}

interface StarterCardsProps {
  prompts: string[];
  onPick: (prompt: string) => void;
}

export function StarterCards({ prompts, onPick }: StarterCardsProps) {
  return (
    <div className="px-3 pt-3 pb-6 md:px-4">
      <div className="animate-in fade-in mx-auto grid w-full max-w-3xl grid-cols-1 gap-2 duration-700 sm:grid-cols-2">
        {prompts.map((prompt) => {
          const Icon = iconFor(prompt);
          return (
            <button
              key={prompt}
              type="button"
              onClick={() => onPick(prompt)}
              className="group border-border bg-card/50 hover:border-primary/40 hover:bg-card focus-visible:ring-ring/50 focus-visible:border-ring duration-base ease-out-quad flex min-h-12 items-center gap-3 rounded-2xl border px-3 py-2.5 text-left text-sm transition-all outline-none hover:-translate-y-px hover:shadow-sm focus-visible:ring-[3px]"
            >
              <span className="bg-primary/10 text-primary group-hover:bg-primary/15 flex size-8 shrink-0 items-center justify-center rounded-xl transition-colors">
                <Icon className="size-4" />
              </span>
              <span className="text-muted-foreground group-hover:text-foreground min-w-0 transition-colors">
                {prompt}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
