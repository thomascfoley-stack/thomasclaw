"use client";

import { useEffect, useState } from "react";
import { useTheme } from "next-themes";

// The graph draws on WebGL/canvas, which can't read CSS variables, so the
// theme tokens are resolved to hex here and re-read when the theme flips.
export interface GraphPalette {
  background: string;
  foreground: string;
  mutedForeground: string;
  border: string;
  primary: string;
  categorical: string[];
  fontFamily: string;
}

const CHART_TOKENS = [
  "--chart-1",
  "--chart-2",
  "--chart-3",
  "--chart-4",
  "--chart-5",
] as const;

function readPalette(): GraphPalette | null {
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  const styles = getComputedStyle(document.documentElement);
  // Tokens with alpha (the dark theme's border) are composited over the
  // page background, as the browser would draw them.
  const paint = (color: string, under: string | null): string => {
    ctx.clearRect(0, 0, 1, 1);
    if (under) {
      ctx.fillStyle = under;
      ctx.fillRect(0, 0, 1, 1);
    }
    ctx.fillStyle = "#808080";
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 1, 1);
    const [r = 0, g = 0, b = 0] = ctx.getImageData(0, 0, 1, 1).data;
    return toHex(r, g, b);
  };
  const background = paint(
    styles.getPropertyValue("--background").trim(),
    null,
  );
  const resolve = (token: string): string =>
    paint(styles.getPropertyValue(token).trim(), background);
  return {
    background,
    foreground: resolve("--foreground"),
    mutedForeground: resolve("--muted-foreground"),
    border: resolve("--border"),
    primary: resolve("--primary"),
    categorical: CHART_TOKENS.map(resolve),
    fontFamily: getComputedStyle(document.body).fontFamily,
  };
}

function toHex(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

// a blended toward b by t (0 = a, 1 = b), in sRGB.
export function mixHex(a: string, b: string, t: number): string {
  const pa = parseInt(a.slice(1), 16);
  const pb = parseInt(b.slice(1), 16);
  const ch = (p: number, shift: number) => (p >> shift) & 255;
  const lerp = (x: number, y: number) => Math.round(x + (y - x) * t);
  return toHex(
    lerp(ch(pa, 16), ch(pb, 16)),
    lerp(ch(pa, 8), ch(pb, 8)),
    lerp(ch(pa, 0), ch(pb, 0)),
  );
}

export function useGraphPalette(): GraphPalette | null {
  const { resolvedTheme } = useTheme();
  const [palette, setPalette] = useState<GraphPalette | null>(null);
  useEffect(() => {
    // The class flips before this runs; a frame later the new tokens apply.
    const frame = requestAnimationFrame(() => setPalette(readPalette()));
    return () => cancelAnimationFrame(frame);
  }, [resolvedTheme]);
  return palette;
}
