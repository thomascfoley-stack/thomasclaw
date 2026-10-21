import "server-only";

import { TRPCError } from "@trpc/server";
import moment from "moment-timezone";
import type { Prisma } from "~/generated/prisma/client";
import { db } from "~/server/clients/db";
import {
  ICP_FIT_THRESHOLD,
  RADAR_TIMING,
  RADAR_WINDOW_HOURS,
} from "~/server/radar/config";
import type { ManualRepResult } from "~/server/radar/rep-actions";
import {
  monitoredRolesOf,
  scanDaysOf,
  type RadarSettingsRow,
} from "~/server/radar/settings";
import {
  COUNTED_SIGNAL_WHERE,
  type FeedFilter,
  type RadarWindow,
  type RepStatus,
  type Tier,
  type TrackedRole,
} from "~/server/radar/types";

// Shared query helpers for the radar tRPC router (docs/competitor-radar.md,
// WP3). Every window and cut-off counts back from asOf, the tiersAsOf of the
// latest finalized activity scan, so the dashboard and Slack agree.

export const RADAR_SETTINGS_ID = "singleton";
export const TERMINAL_SCAN_STATUSES = [
  "completed",
  "partial",
  "failed",
] as const;
export const FEED_TEXT_MAX = 280;

// Mirrors vercel.json (UTC schedules). Hobby fires anywhere within the hour.
// The activity cron fires daily; the route scans on RadarSettings.scanDays
// only and skips other days.
export const RADAR_VERCEL_CRONS: ReadonlyArray<{
  path: string;
  schedule: string;
  label: string;
}> = [
  {
    path: "/api/radar/scan",
    schedule: "0 14 * * *",
    label:
      "Activity scan on scan days, 7 AM PDT / 6 AM PST (Hobby: may start up to an hour late)",
  },
  {
    path: "/api/radar/roster",
    schedule: "0 13 * * 1",
    label:
      "Roster refresh, Monday 6 AM PDT / 5 AM PST (Hobby: may start up to an hour late)",
  },
];

// ---- asOf and windows -------------------------------------------------------

// Latest activity scan with tiersAsOf set. Every finalize (completed, partial
// or failed) recomputes tiers and records tiersAsOf.
export async function getAsOf(): Promise<{
  asOf: Date | null;
  scanId: string | null;
}> {
  const scan = await db.radarScan.findFirst({
    where: { kind: "activity", tiersAsOf: { not: null } },
    orderBy: { tiersAsOf: "desc" },
    select: { id: true, tiersAsOf: true },
  });
  if (!scan?.tiersAsOf) return { asOf: null, scanId: null };
  return { asOf: scan.tiersAsOf, scanId: scan.id };
}

export function windowStart(asOf: Date, window: RadarWindow): Date | null {
  const hours = RADAR_WINDOW_HOURS[window];
  if (hours === null) return null;
  return new Date(asOf.getTime() - hours * 3_600_000);
}

export function icpCompanyWhere(
  icpOnly: boolean,
): Prisma.RadarCompanyWhereInput {
  if (!icpOnly) return {};
  return {
    OR: [
      { icpFit: { gte: ICP_FIT_THRESHOLD } },
      { icpFit: null, hasIcpBuyer: true },
    ],
  };
}

// Feed rows by filter (docs/competitor-radar.md 4.9):
//   signals  - ready AND judged "signal" (the only rows that count; KPI
//              tiles and competitor bars use this one)
//   unjudged - ready, not judged yet or the judge was unavailable
//   noise    - excluded by the quality stage (noise_* reasons), to audit
//   excluded - every other exclusion (non-technical author, colleague, ...)
export function feedSignalWhere(a: {
  asOf: Date;
  window: RadarWindow;
  icpOnly: boolean;
  companyId?: string;
  competitorSlug?: string;
  filter?: FeedFilter;
}): Prisma.RadarSignalWhereInput {
  const start = windowStart(a.asOf, a.window);
  const base: Prisma.RadarSignalWhereInput = {
    firstSeenAt: { lte: a.asOf },
    ...(start ? { actedAt: { gt: start } } : {}),
    ...(a.companyId ? { companyId: a.companyId } : {}),
    ...(a.competitorSlug ? { competitor: { slug: a.competitorSlug } } : {}),
  };
  const company: Prisma.RadarSignalWhereInput = {
    company: { is: { excludedAs: null, ...icpCompanyWhere(a.icpOnly) } },
  };
  switch (a.filter ?? "signals") {
    case "signals":
      return { ...base, ...COUNTED_SIGNAL_WHERE, ...company };
    case "unjudged":
      return {
        ...base,
        status: "ready",
        OR: [{ qualityVerdict: null }, { qualityVerdict: "unjudged" }],
        ...company,
      };
    case "noise":
      return {
        ...base,
        status: "excluded",
        excludedReason: { startsWith: NOISE_REASON_PREFIX },
      };
    case "excluded":
      return {
        ...base,
        status: "excluded",
        NOT: [{ excludedReason: { startsWith: NOISE_REASON_PREFIX } }],
      };
  }
}

export const NOISE_REASON_PREFIX = "noise_";

// Accounts shown for a window: never an excluded company, tiered, with a
// ready signal inside the window. Cooled only appears under "all".
export function accountWhere(a: {
  asOf: Date;
  window: RadarWindow;
  icpOnly: boolean;
}): Prisma.RadarCompanyWhereInput {
  const start = windowStart(a.asOf, a.window);
  return {
    excludedAs: null,
    tier: a.window === "all" ? { not: null } : { in: ["super", "hot", "warm"] },
    ...(start ? { lastSignalAt: { gt: start } } : {}),
    ...icpCompanyWhere(a.icpOnly),
  };
}

export function monitoredRepWhere(
  roles: readonly TrackedRole[],
): Prisma.RadarRepWhereInput {
  return {
    status: "active",
    OR: [{ pinned: true }, { role: { in: [...roles] } }],
  };
}

export function accountTiersFor(window: RadarWindow): Tier[] {
  return window === "all"
    ? ["super", "hot", "warm", "cooled"]
    : ["super", "hot", "warm"];
}

// CEO leads shown for a window (docs/radar-redesign-plan.md 2.3): on a
// non-excluded company, live unless includeExpired, and with the CEO's
// engagement, the confirmation or the latest status change inside the
// window. "all" keeps every lead the status filter allows.
export function ceoLeadWhere(a: {
  asOf: Date;
  window: RadarWindow;
  icpOnly: boolean;
  includeExpired: boolean;
}): Prisma.RadarCeoLeadWhereInput {
  const start = windowStart(a.asOf, a.window);
  return {
    ...(a.includeExpired ? {} : { status: { not: "expired" } }),
    ...(start
      ? {
          OR: [
            { ceoActedAt: { gt: start } },
            { corroboratedAt: { gt: start } },
            { statusChangedAt: { gt: start } },
          ],
        }
      : {}),
    company: { is: { excludedAs: null, ...icpCompanyWhere(a.icpOnly) } },
  };
}

// ---- String columns -> typed values ----------------------------------------

// The radar_* kind/status columns are plain strings (docs D11). Narrow them to
// their const tuples without casts; unknown values come back as null.
export function member<T extends string>(
  values: readonly T[],
  v: string | null | undefined,
): T | null {
  if (v === null || v === undefined) return null;
  return values.find((x) => x === v) ?? null;
}

export function clampFeedText(s: string | null): string | null {
  if (!s) return null;
  const t = s.trim();
  if (!t) return null;
  return t.length > FEED_TEXT_MAX ? `${t.slice(0, FEED_TEXT_MAX - 1)}…` : t;
}

// ---- Time -------------------------------------------------------------------

// "Oct 13, 7:00 AM PT" (server-side formatting uses moment-timezone).
export function formatPtLabel(d: Date): string {
  return moment(d).tz(RADAR_TIMING.timeZone).format("MMM D, h:mm A [PT]");
}

// Month-to-date spend counts from the start of the current month in PT.
export function monthStartPt(now: Date): Date {
  return moment(now).tz(RADAR_TIMING.timeZone).startOf("month").toDate();
}

// ---- Settings and Slack status ---------------------------------------------

export function settingsView(row: RadarSettingsRow) {
  return {
    slackChannelId: row.slackChannelId,
    slackChannelLabel: row.slackChannelLabel,
    monitoredRoles: monitoredRolesOf(row),
    scanDays: scanDaysOf(row),
    activityMaxItemsPerProfile: row.activityMaxItemsPerProfile,
    activityBatchSize: row.activityBatchSize,
    scanBudgetUsd: row.scanBudgetUsd,
    monthlyBudgetUsd: row.monthlyBudgetUsd,
    enrichMaxPersonsPerScan: row.enrichMaxPersonsPerScan,
    publishMaxAgeHours: row.publishMaxAgeHours,
    corroborationWindowDays: row.corroborationWindowDays,
    digMaxItemsPerProfile: row.digMaxItemsPerProfile,
    digCooldownDays: row.digCooldownDays,
    maxDigsPerScan: row.maxDigsPerScan,
    digBudgetUsd: row.digBudgetUsd,
    updatedByEmail: row.updatedByEmail,
    updatedAt: row.updatedAt,
  };
}

export type SlackStatus = "ok" | "no_sender" | "error";

// "error" when the last failure is newer than the last success.
export function slackStatusOf(row: {
  slackSenderUserId: string | null;
  lastSlackOkAt: Date | null;
  lastSlackErrorAt: Date | null;
}): SlackStatus {
  if (!row.slackSenderUserId) return "no_sender";
  if (
    row.lastSlackErrorAt &&
    (!row.lastSlackOkAt ||
      row.lastSlackErrorAt.getTime() > row.lastSlackOkAt.getTime())
  ) {
    return "error";
  }
  return "ok";
}

// ---- Manual rep actions -----------------------------------------------------

// ok:false codes are TRPCError codes (NOT_FOUND | CONFLICT | BAD_REQUEST).
export function unwrapManualRepResult(r: ManualRepResult): {
  repId: string;
  status: RepStatus;
} {
  if (!r.ok) throw new TRPCError({ code: r.code, message: r.message });
  return { repId: r.repId, status: r.status };
}
