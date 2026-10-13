import "server-only";

import moment from "moment-timezone";
import type { RadarSettings } from "~/generated/prisma/client";
import { db } from "~/server/clients/db";
import { RADAR_DEFAULT_SCAN_DAYS, RADAR_TIMING } from "./config";
import {
  SCAN_DAYS,
  scanDaySchema,
  trackedRoleSchema,
  type ScanDay,
  type TrackedRole,
} from "./types";

export type RadarSettingsRow = RadarSettings;

const SINGLETON_ID = "singleton";

// Creates the singleton with the schema defaults on first use.
export async function getRadarSettings(): Promise<RadarSettingsRow> {
  return db.radarSettings.upsert({
    where: { id: SINGLETON_ID },
    create: {},
    update: {},
  });
}

export function monitoredRolesOf(s: RadarSettingsRow): TrackedRole[] {
  const roles: TrackedRole[] = [];
  for (const value of s.monitoredRoles) {
    const parsed = trackedRoleSchema.safeParse(value);
    if (parsed.success && !roles.includes(parsed.data)) roles.push(parsed.data);
  }
  return roles;
}

// Valid scan days in week order (Mon..Sun). Never empty: a row with no valid
// day falls back to the default days rather than silently never scanning.
export function scanDaysOf(s: Pick<RadarSettingsRow, "scanDays">): ScanDay[] {
  const valid = new Set<ScanDay>();
  for (const value of s.scanDays) {
    const parsed = scanDaySchema.safeParse(value);
    if (parsed.success) valid.add(parsed.data);
  }
  const ordered = SCAN_DAYS.filter((d) => valid.has(d));
  return ordered.length > 0 ? ordered : [...RADAR_DEFAULT_SCAN_DAYS];
}

// Roles switched back on in monitoredRoles: their unpinned active reps become
// monitored again, so their next run is a baseline (the backlog from while the
// role was off is stored and tiered, never posted one by one).
export async function rebaselineNewlyMonitoredRoles(
  before: readonly TrackedRole[],
  after: readonly TrackedRole[],
): Promise<number> {
  const enabled = after.filter((r) => !before.includes(r));
  if (enabled.length === 0) return 0;
  const reps = await db.radarRep.findMany({
    where: { status: "active", pinned: false, role: { in: enabled } },
    select: { id: true },
  });
  if (reps.length === 0) return 0;
  const res = await db.radarRepMonitor.updateMany({
    where: { repId: { in: reps.map((r) => r.id) } },
    data: { monitoredSince: null },
  });
  return res.count;
}

export async function recordSlackOutcome(
  o: { ok: true } | { ok: false; code: string },
): Promise<void> {
  const now = new Date();
  const data = o.ok
    ? { lastSlackOkAt: now, lastSlackError: null }
    : { lastSlackError: o.code.slice(0, 200), lastSlackErrorAt: now };
  await db.radarSettings.upsert({
    where: { id: SINGLETON_ID },
    create: data,
    update: data,
  });
}

// Month-to-date Apify spend (PT calendar month), the monthlyBudgetUsd cap.
export async function monthToDateUsd(now: Date): Promise<number> {
  const start = moment.tz(now, RADAR_TIMING.timeZone).startOf("month").toDate();
  const agg = await db.radarScan.aggregate({
    where: { startedAt: { gte: start } },
    _sum: { costUsd: true },
  });
  return agg._sum.costUsd ?? 0;
}
