"use client";

import { useEffect, useRef } from "react";
import { PixelCanvas } from "./pixel-canvas";
import { drawLive } from "./pixel-art";
import { prefersReducedMotion, subscribeFrame } from "./animation-loop";
import { byNewest, shortTime, type OfficeBot } from "./office-model";

const MAX_ITEMS = 60;

export function ActivityTicker({
  bots,
  nowMs,
  onSelect,
}: {
  bots: OfficeBot[];
  nowMs: number;
  onSelect: (id: string) => void;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const paused = useRef(false);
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

  useEffect(() => {
    if (prefersReducedMotion()) return;
    let x = 0;
    return subscribeFrame({
      current: (_t, dt) => {
        const track = trackRef.current;
        if (!track || paused.current) return;
        const half = track.scrollWidth / 2;
        x = half > 0 ? (x + dt * 0.04) % half : 0;
        track.style.transform = `translateX(${-x}px)`;
      },
    });
  }, []);

  return (
    <footer
      aria-label="Recent activity"
      className="bg-card flex items-stretch overflow-hidden rounded-lg border"
    >
      <div className="bg-muted flex shrink-0 items-center gap-1.5 px-3 text-xs font-semibold">
        <PixelCanvas
          width={10}
          height={10}
          draw={drawLive}
          className="size-2.5"
        />
        Live
      </div>
      <div
        className="min-w-0 flex-1 overflow-hidden"
        onMouseEnter={() => {
          paused.current = true;
        }}
        onMouseLeave={() => {
          paused.current = false;
        }}
      >
        {items.length === 0 ? (
          <p className="text-muted-foreground p-2.5 text-sm">
            No recent activity yet.
          </p>
        ) : (
          <div ref={trackRef} className="flex w-max will-change-transform">
            {[0, 1].map((copy) => (
              <div
                key={copy}
                aria-hidden={copy === 1 ? true : undefined}
                className="flex"
              >
                {items.map((a, i) => (
                  <button
                    key={`${copy}-${i}`}
                    type="button"
                    tabIndex={copy === 1 ? -1 : 0}
                    onClick={() => onSelect(a.botId)}
                    className="hover:bg-muted flex cursor-pointer items-baseline gap-1.5 border-r px-3.5 py-2.5 text-[12.5px] whitespace-nowrap"
                  >
                    <span className="text-muted-foreground font-mono text-[11.5px]">
                      {shortTime(a.at, nowMs)}
                    </span>
                    <b>{a.botName}</b>
                    <span className="text-muted-foreground max-w-[420px] truncate">
                      {a.text}
                    </span>
                  </button>
                ))}
              </div>
            ))}
          </div>
        )}
      </div>
    </footer>
  );
}
