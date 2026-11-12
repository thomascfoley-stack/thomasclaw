"use client";

import { RotateCcw, X } from "lucide-react";
import { Button } from "~/components/ui/button";
import { Progress } from "~/components/ui/progress";

export type ReplayView = {
  index: number;
  total: number;
  speaker: string;
  done: boolean;
  live: boolean;
};

// Where the smoke break playing on the map has got to: which line, who is
// speaking, and a way to run it again once it ends.
export function ReplayBar({
  view,
  onAgain,
  onStop,
}: {
  view: ReplayView;
  onAgain: () => void;
  onStop?: () => void;
}) {
  const line = Math.min(view.index + 1, view.total);
  return (
    <div
      className="bg-card/95 pointer-events-auto flex w-full max-w-md items-center gap-3 rounded-xl border px-3 py-2 text-xs shadow-lg backdrop-blur"
      role="status"
      aria-live="off"
    >
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <span className="truncate font-medium">
            {view.live
              ? `Live at the dumpster, ${view.speaker} speaking`
              : view.done
                ? "Replay finished"
                : `Replay, ${view.speaker} speaking`}
          </span>
          <span className="text-muted-foreground shrink-0 tabular-nums">
            {view.live ? `Line ${line}` : `Line ${line} of ${view.total}`}
          </span>
        </div>
        {!view.live && (
          <Progress
            className="mt-1.5 h-1.5"
            value={view.total ? (line / view.total) * 100 : 0}
            aria-label="Replay progress"
          />
        )}
      </div>
      {!view.live && view.done && (
        <Button
          size="sm"
          variant="secondary"
          className="h-10 shrink-0 px-2.5 md:h-7"
          onClick={onAgain}
        >
          <RotateCcw className="size-4" />
          Replay again
        </Button>
      )}
      {!view.live && onStop && (
        <Button
          size="icon"
          variant="ghost"
          className="size-10 shrink-0 md:size-7"
          aria-label="Stop replay"
          onClick={onStop}
        >
          <X className="size-4" />
        </Button>
      )}
    </div>
  );
}
