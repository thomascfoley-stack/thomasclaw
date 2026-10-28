"use client";

import { useEffect, useLayoutEffect, useRef, type CSSProperties } from "react";
import { cn } from "~/lib/utils";
import { prefersReducedMotion, subscribeFrame } from "./animation-loop";

type Draw = (ctx: CanvasRenderingContext2D, t: number) => void;

// A canvas redrawn every frame by the shared loop. With reduced motion it
// draws a still frame once a second, so state changes still show.
export function PixelCanvas({
  width,
  height,
  draw,
  label,
  className,
  style,
}: {
  width: number;
  height: number;
  draw: Draw;
  label?: string;
  className?: string;
  style?: CSSProperties;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawRef = useRef(draw);
  useLayoutEffect(() => {
    drawRef.current = draw;
  });

  useEffect(() => {
    const reduce = prefersReducedMotion();
    let lastDraw = -Infinity;
    return subscribeFrame({
      current: (t) => {
        if (reduce && t - lastDraw < 1000) return;
        lastDraw = t;
        const ctx = canvasRef.current?.getContext("2d");
        if (!ctx) return;
        ctx.imageSmoothingEnabled = false;
        drawRef.current(ctx, reduce ? 0 : t);
      },
    });
  }, []);

  return (
    <canvas
      ref={canvasRef}
      width={width}
      height={height}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn("block [image-rendering:pixelated]", className)}
      style={style}
    />
  );
}
