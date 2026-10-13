import "server-only";

import { env } from "~/env";
import { isQstashEnabled } from "~/server/clients/qstash";
import { RADAR_TIMING } from "./config";
import type { RadarWindow } from "./types";

export type RadarRoute = "scan" | "roster" | "tick" | "apify-webhook";

export const RADAR_NOT_CONFIGURED_MESSAGE =
  "APIFY_TOKEN is not set: Radar scans are disabled.";

export function isRadarConfigured(): boolean {
  return !!env.APIFY_TOKEN;
}

export function radarBaseUrl(): string | null {
  const base = env.NEXT_PUBLIC_APP_URL;
  if (!base) return null;
  return base.replace(/\/+$/, "");
}

function isPrivateIpv4(hostname: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}

export function isPublicHttpsUrl(url: string | null): boolean {
  if (!url) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  const host = parsed.hostname.toLowerCase();
  if (!host || host === "localhost" || host === "[::1]" || host === "::1") {
    return false;
  }
  if (
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".test")
  ) {
    return false;
  }
  if (host.startsWith("[")) return false;
  return !isPrivateIpv4(host);
}

export function radarWebhooksEnabled(): boolean {
  return isPublicHttpsUrl(radarBaseUrl()) && !!env.RADAR_APIFY_WEBHOOK_SECRET;
}

export function radarRouteUrl(route: RadarRoute): string {
  const base = radarBaseUrl();
  if (!base) {
    throw new Error("[radar] NEXT_PUBLIC_APP_URL is not set");
  }
  return `${base}/api/radar/${route}`;
}

export function radarDashboardUrl(p?: {
  company?: string;
  window?: RadarWindow;
  view?: "accounts" | "reps" | "settings";
}): string {
  const params = new URLSearchParams();
  if (p?.view) params.set("view", p.view);
  if (p?.window) params.set("window", p.window);
  if (p?.company) params.set("company", p.company);
  const query = params.toString();
  const path = `/dashboard/radar${query ? `?${query}` : ""}`;
  return `${radarBaseUrl() ?? ""}${path}`;
}

export function radarQstashEnabled(): boolean {
  return (
    isQstashEnabled() &&
    isPublicHttpsUrl(radarBaseUrl()) &&
    (!!env.QSTASH_CURRENT_SIGNING_KEY || !!env.QSTASH_NEXT_SIGNING_KEY)
  );
}

export function radarCatchUpAllowed(): boolean {
  return env.NODE_ENV === "production" && isPublicHttpsUrl(radarBaseUrl());
}

export function invocationDeadline(startedAtMs: number): number {
  return startedAtMs + RADAR_TIMING.invocationBudgetMs;
}
