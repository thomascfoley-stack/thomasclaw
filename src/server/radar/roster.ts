import "server-only";

import type { Prisma } from "~/generated/prisma/client";
import { db } from "~/server/clients/db";
import type { SlackMessage } from "~/server/clients/radar-slack";
import { categoriesByCompetitor } from "./categories";
import { matchCompetitor, type CompetitorMatcher } from "./companies";
import { RADAR_ROSTER, TRACKED_ROLE_LABELS } from "./config";
import { loadCompetitorMatchers, type IngestCtx } from "./ingest";
import {
  CEO_EVENT_VALUES,
  decideRecheckOutcome,
  decideRosterObservation,
  observeTitle,
  type PlannedRepEvent,
  type RepDecision,
  type RepSnapshot,
} from "./lifecycle";
import {
  canonicalProfileUrl,
  isSafeLinkedinSlug,
  profileSlugFromUrl,
  sameProfileUrl,
} from "./linkedin";
import { normalizeProfileItem, normalizeRosterItem } from "./normalize";
import { APIFY_PLAN_LIMIT, countPlanRefusedRuns } from "./plan-limit";
import {
  isTruncatedRosterRun,
  summarizeRosterTruncation,
  truncatedCompetitorIds,
} from "./roster-truncation";
import { radarDashboardUrl } from "./runtime";
import { isUniqueViolation } from "./runs";
import { rosterSlot } from "./scan-slots";
import {
  buildRosterMessages,
  type NewCompetitorItem,
  type RosterChangeItem,
} from "./slack-format";
import {
  REP_EVENT_TYPES,
  REP_STATUSES,
  ROSTER_PURPOSES,
  jsonValueSchema,
  trackedRoleSchema,
  type CompanyRef,
  type JsonValue,
  type NormalizedProfile,
  type NormalizedRosterMember,
  type RepEventSource,
  type RepEventType,
  type RepStatus,
  type TrackedRole,
} from "./types";

// Weekly roster refresh and profile re-checks (docs/competitor-radar.md
// sections 1.4 and 3.12). Every rep change is a conditional updateMany on the
// rep's expected state, and its RadarRepEvent rows are written in the same
// transaction, so concurrent processors (two roster runs finishing together,
// a webhook racing the tick) never double-write an event.

const UPDATE_BATCH = 50;
const TX_TIMEOUT_MS = 20_000;

const REP_SELECT = {
  id: true,
  competitorId: true,
  linkedinUrl: true,
  vanityUrl: true,
  linkedinProfileId: true,
  status: true,
  role: true,
  isCeo: true,
  pinned: true,
  title: true,
} satisfies Prisma.RadarRepSelect;

type RepRow = Prisma.RadarRepGetPayload<{ select: typeof REP_SELECT }>;

function parseRole(value: string | null): TrackedRole | null {
  if (value === null) return null;
  const parsed = trackedRoleSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function parseStatus(value: string): RepStatus {
  return REP_STATUSES.find((s) => s === value) ?? "active";
}

function parseEventType(value: string): RepEventType | null {
  return REP_EVENT_TYPES.find((t) => t === value) ?? null;
}

export function toRepSnapshot(row: RepRow): RepSnapshot {
  return {
    id: row.id,
    competitorId: row.competitorId,
    status: parseStatus(row.status),
    role: parseRole(row.role),
    isCeo: row.isCeo,
    pinned: row.pinned,
    title: row.title,
  };
}

// Expected-state fence for a conditional update: the row must still be what
// the decision was computed from (raw column values, as read).
export function repFence(
  row: Pick<RepRow, "id" | "status" | "role" | "isCeo">,
): Prisma.RadarRepWhereInput {
  return { id: row.id, status: row.status, role: row.role, isCeo: row.isCeo };
}

type EventMeta = {
  source: RepEventSource;
  actorEmail: string | null;
  scanId: string | null;
  at: Date;
};

// competitorId: the rep's competitor before the change; an event that names
// its own competitor (a move) overrides it.
function eventRows(
  repId: string,
  events: readonly PlannedRepEvent[],
  meta: EventMeta,
  competitorId: string | null,
): Prisma.RadarRepEventCreateManyInput[] {
  return events.map((e) => ({
    repId,
    competitorId: e.competitorId ?? competitorId,
    type: e.type,
    fromValue: e.fromValue?.slice(0, 300) ?? null,
    toValue: e.toValue?.slice(0, 300) ?? null,
    at: meta.at,
    source: meta.source,
    actorEmail: meta.actorEmail,
    scanId: meta.scanId,
  }));
}

export async function writeRepEvents(
  tx: Prisma.TransactionClient,
  rep: { id: string; competitorId: string },
  events: readonly PlannedRepEvent[],
  meta: EventMeta,
): Promise<void> {
  if (events.length === 0) return;
  await tx.radarRepEvent.createMany({
    data: eventRows(rep.id, events, meta, rep.competitorId),
  });
}

// Decision -> Prisma data. Status bookkeeping (statusChangedAt, departedAt)
// is stamped here because the pure decision has no clock.
function decisionData(
  current: RepSnapshot,
  decision: RepDecision,
  now: Date,
): Prisma.RadarRepUncheckedUpdateManyInput {
  const u = decision.update;
  const data: Prisma.RadarRepUncheckedUpdateManyInput = {};
  if (u.role !== undefined) data.role = u.role;
  if (u.isCeo !== undefined) data.isCeo = u.isCeo;
  if (u.title !== undefined) data.title = u.title;
  if (u.pinned !== undefined) data.pinned = u.pinned;
  if (u.competitorId !== undefined) data.competitorId = u.competitorId;
  if (u.departedToCompany !== undefined) {
    data.departedToCompany = u.departedToCompany;
  }
  if (u.departedAt !== undefined) data.departedAt = u.departedAt;
  if (u.status !== undefined && u.status !== current.status) {
    data.status = u.status;
    data.statusChangedAt = now;
    if (u.status === "departed" && u.departedAt === undefined) {
      data.departedAt = now;
    }
  }
  // Re-activated by the roster (rejoined after departed/out_of_scope, or seen
  // at another competitor): activity from before now belonged to another
  // employer or role, so ingest excludes it (before_rep_joined).
  if (becomesMonitoredAgain(data)) data.signalsFromAt = now;
  return data;
}

// A rep update that makes the rep monitored again: status flips to active, or
// the rep moves to another competitor. Its (rep, kind) monitors are reset so
// the next run is a baseline (stored and tiered, never posted one by one).
export function becomesMonitoredAgain(
  data: Prisma.RadarRepUncheckedUpdateManyInput,
): boolean {
  return data.status === "active" || data.competitorId !== undefined;
}

// Resets the baseline state of reps that become monitored again.
export async function rebaselineReps(
  tx: Prisma.TransactionClient,
  repIds: readonly string[],
): Promise<void> {
  if (repIds.length === 0) return;
  await tx.radarRepMonitor.updateMany({
    where: { repId: { in: [...repIds] } },
    data: { monitoredSince: null },
  });
}

type PendingUpdate = {
  repId: string;
  competitorId: string; // before the update
  where: Prisma.RadarRepWhereInput;
  data: Prisma.RadarRepUncheckedUpdateManyInput;
  events: PlannedRepEvent[];
};

// Applies conditional updates in transactions of UPDATE_BATCH; events are
// written only for rows whose fenced update matched. Returns the applied ones.
async function applyUpdates(
  updates: readonly PendingUpdate[],
  meta: EventMeta,
): Promise<PendingUpdate[]> {
  const applied: PendingUpdate[] = [];
  for (let i = 0; i < updates.length; i += UPDATE_BATCH) {
    const batch = updates.slice(i, i + UPDATE_BATCH);
    const batchApplied = await db.$transaction(
      async (tx) => {
        const done: PendingUpdate[] = [];
        const rows: Prisma.RadarRepEventCreateManyInput[] = [];
        const rebaseline: string[] = [];
        for (const u of batch) {
          const res = await tx.radarRep.updateMany({
            where: u.where,
            data: u.data,
          });
          if (res.count !== 1) continue; // changed concurrently: the other writer owns it
          done.push(u);
          rows.push(...eventRows(u.repId, u.events, meta, u.competitorId));
          if (becomesMonitoredAgain(u.data)) rebaseline.push(u.repId);
        }
        if (rows.length > 0) await tx.radarRepEvent.createMany({ data: rows });
        await rebaselineReps(tx, rebaseline);
        return done;
      },
      { timeout: TX_TIMEOUT_MS },
    );
    applied.push(...batchApplied);
  }
  return applied;
}

function countEvents(
  applied: readonly PendingUpdate[],
  type: RepEventType,
): number {
  return applied.reduce(
    (n, u) => n + u.events.filter((e) => e.type === type).length,
    0,
  );
}

// ---- Roster ingest ----

type RosterMatch = {
  competitor: CompetitorMatcher;
  title: string | null;
  company: CompanyRef;
};

type RosterObservation = {
  member: NormalizedRosterMember;
  matches: RosterMatch[];
};

export type RosterIngestResult = {
  upserted: number;
  joined: number;
  outOfScope: number;
  roleChanged: number;
  skippedNotTracked: number;
  skippedNoCompetitor: number;
  skippedInvalid: number;
};

// Learns RadarCompetitor.linkedinCompanyId from roster positions (the
// employees actor returns /company/<numeric id> URLs). Best effort.
async function learnCompetitorIds(
  observations: Iterable<RosterObservation>,
  competitors: CompetitorMatcher[],
): Promise<void> {
  const learned = new Map<string, string>();
  const taken = new Set(
    competitors.flatMap((c) =>
      c.linkedinCompanyId ? [c.linkedinCompanyId] : [],
    ),
  );
  for (const o of observations) {
    for (const m of o.matches) {
      const companyId = m.company.linkedinCompanyId;
      if (m.competitor.linkedinCompanyId || !companyId) continue;
      if (taken.has(companyId) || learned.has(m.competitor.id)) continue;
      learned.set(m.competitor.id, companyId);
      taken.add(companyId);
    }
  }
  for (const [competitorId, linkedinCompanyId] of learned) {
    try {
      const res = await db.radarCompetitor.updateMany({
        where: { id: competitorId, linkedinCompanyId: null },
        data: { linkedinCompanyId },
      });
      if (res.count === 1) {
        const target = competitors.find((c) => c.id === competitorId);
        if (target) target.linkedinCompanyId = linkedinCompanyId;
      }
    } catch (error) {
      console.warn(
        `[radar] could not learn linkedinCompanyId for competitor ${competitorId}`,
        error instanceof Error ? error.message : error,
      );
    }
  }
}

function personNameKey(name: string | null): string | null {
  const key = name?.toLowerCase().replace(/\s+/g, " ").trim();
  if (!key) return null;
  return key;
}

// A manual rep (added by URL, member id unknown) that is the same person as a
// roster member: same competitor and the same real name (not the URL slug
// used as a placeholder name). Only an unambiguous single match counts.
export function matchUnresolvedManualRep<
  R extends Pick<RepRow, "id" | "competitorId" | "linkedinUrl"> & {
    name: string;
  },
>(
  reps: readonly R[],
  member: Pick<NormalizedRosterMember, "name">,
  matches: ReadonlyArray<{ competitor: { id: string } }>,
  handled: ReadonlySet<string>,
): R | null {
  const key = personNameKey(member.name);
  if (!key) return null;
  const competitorIds = new Set(matches.map((m) => m.competitor.id));
  const hits = reps.filter((r) => {
    if (handled.has(r.id) || !competitorIds.has(r.competitorId)) return false;
    const slug = profileSlugFromUrl(r.linkedinUrl);
    const repKey = personNameKey(r.name);
    return repKey === key && repKey !== personNameKey(slug);
  });
  return hits.length === 1 ? (hits[0] ?? null) : null;
}

export async function ingestRosterItems(
  ctx: IngestCtx,
  a: { items: readonly JsonValue[] },
): Promise<RosterIngestResult> {
  const result: RosterIngestResult = {
    upserted: 0,
    joined: 0,
    outOfScope: 0,
    roleChanged: 0,
    skippedNotTracked: 0,
    skippedNoCompetitor: 0,
    skippedInvalid: 0,
  };
  if (a.items.length === 0) return result;

  const competitors = await loadCompetitorMatchers();
  const observations = new Map<string, RosterObservation>();
  for (const raw of a.items) {
    const parsed = normalizeRosterItem(raw);
    if (!parsed.ok) {
      result.skippedInvalid += 1;
      continue;
    }
    const member = parsed.value;
    const matches: RosterMatch[] = [];
    for (const p of member.positions) {
      const competitor = matchCompetitor(p.company, competitors);
      if (competitor)
        matches.push({ competitor, title: p.title, company: p.company });
    }
    if (matches.length === 0) {
      result.skippedNoCompetitor += 1;
      continue;
    }
    // One person can be returned by several roster queries: first wins.
    if (!observations.has(member.linkedinUrl)) {
      observations.set(member.linkedinUrl, { member, matches });
    }
  }
  if (observations.size === 0) return result;

  await learnCompetitorIds(observations.values(), competitors);

  const urls = [...observations.keys()];
  const profileIds = [...observations.values()].flatMap((o) =>
    o.member.linkedinProfileId ? [o.member.linkedinProfileId] : [],
  );
  // Also loads manually added reps whose LinkedIn member id is not known yet:
  // the roster returns them under a URN URL, so they are matched by
  // competitor + name rather than duplicated (the weekly re-check then learns
  // the id, see learnRecheckIdentity).
  const existingRows = await db.radarRep.findMany({
    where: {
      OR: [
        { linkedinUrl: { in: urls } },
        ...(profileIds.length > 0
          ? [{ linkedinProfileId: { in: profileIds } }]
          : []),
        { linkedinProfileId: null, addedByEmail: { not: null } },
      ],
    },
    select: { ...REP_SELECT, name: true, addedByEmail: true },
  });
  const byUrl = new Map(existingRows.map((r) => [r.linkedinUrl, r]));
  const byProfileId = new Map(
    existingRows.flatMap((r) =>
      r.linkedinProfileId ? [[r.linkedinProfileId, r] as const] : [],
    ),
  );
  const unresolvedManual = existingRows.filter(
    (r) => r.linkedinProfileId === null && r.addedByEmail !== null,
  );

  const creates: Prisma.RadarRepCreateManyInput[] = [];
  const updates: PendingUpdate[] = [];
  const now = ctx.now;
  const handled = new Set<string>();

  for (const { member, matches } of observations.values()) {
    const existing =
      byUrl.get(member.linkedinUrl) ??
      (member.linkedinProfileId
        ? byProfileId.get(member.linkedinProfileId)
        : undefined) ??
      matchUnresolvedManualRep(unresolvedManual, member, matches, handled);
    if (existing && handled.has(existing.id)) continue;
    // Prefer the rep's current competitor when the person holds positions at
    // several competitors, so they never flip between them week to week.
    const pick =
      (existing
        ? matches.find((m) => m.competitor.id === existing.competitorId)
        : undefined) ?? matches[0];
    if (!pick) continue;
    const observed = {
      ...observeTitle(pick.title),
      competitorId: pick.competitor.id,
      companyName: pick.company.name,
    };
    const snapshot = existing ? toRepSnapshot(existing) : null;
    const decision = decideRosterObservation(snapshot, observed);
    if (!decision) {
      result.skippedNotTracked += 1;
      continue;
    }

    if (!existing || !snapshot) {
      creates.push({
        competitorId: pick.competitor.id,
        linkedinUrl: member.linkedinUrl,
        linkedinProfileId:
          member.linkedinProfileId && !byProfileId.has(member.linkedinProfileId)
            ? member.linkedinProfileId
            : null,
        name: member.name,
        title: observed.title,
        role: observed.role,
        isCeo: observed.isCeo,
        status: "active",
        statusChangedAt: now,
        location: member.location,
        firstSeenAt: now,
        lastSeenInRosterAt: now,
      });
      continue;
    }

    handled.add(existing.id);
    const data = decisionData(snapshot, decision, now);
    const movedAway =
      decision.update.status === "departed" &&
      decision.update.competitorId === undefined;
    if (!movedAway) data.lastSeenInRosterAt = now;
    if (snapshot.status !== "excluded") {
      data.name = member.name;
      if (member.location) data.location = member.location;
      if (snapshot.status === "active" || data.status === "active") {
        data.recheckRequestedAt = null;
        data.recheckMisses = 0;
      }
    }
    if (
      !existing.linkedinProfileId &&
      member.linkedinProfileId &&
      !byProfileId.has(member.linkedinProfileId)
    ) {
      data.linkedinProfileId = member.linkedinProfileId;
    }
    updates.push({
      repId: existing.id,
      competitorId: existing.competitorId,
      where: repFence(existing),
      data,
      events: decision.events,
    });
  }

  const meta: EventMeta = {
    source: "auto",
    actorEmail: null,
    scanId: ctx.scanId,
    at: now,
  };

  if (creates.length > 0) {
    const inserted = await db.$transaction(
      async (tx) => {
        const rows = await tx.radarRep.createManyAndReturn({
          data: creates,
          skipDuplicates: true,
          select: { id: true, role: true, competitorId: true },
        });
        const events = rows.flatMap((r) =>
          eventRows(
            r.id,
            [{ type: "joined", fromValue: null, toValue: r.role }],
            meta,
            r.competitorId,
          ),
        );
        if (events.length > 0)
          await tx.radarRepEvent.createMany({ data: events });
        return rows;
      },
      { timeout: TX_TIMEOUT_MS },
    );
    // Rows skipped as duplicates were inserted by a concurrent processor,
    // which also wrote their "joined" events.
    result.upserted += inserted.length;
    result.joined += inserted.length;
  }

  const applied = await applyUpdates(updates, meta);
  result.upserted += applied.length;
  result.joined += countEvents(applied, "joined");
  result.outOfScope += countEvents(applied, "out_of_scope");
  result.roleChanged += countEvents(applied, "role_changed");

  if (result.skippedInvalid > 0) {
    console.warn(
      `[radar] roster run ${ctx.runId}: ${result.skippedInvalid} invalid items skipped`,
    );
  }
  return result;
}

// ---- Re-checks ----

// Competitors searched by a truncated roster run of this scan: their reps'
// absence proves nothing ("all" when a run's companies cannot be resolved).
async function truncatedRosterCompetitors(
  runs: ReadonlyArray<{
    purpose: string;
    status: string;
    error: string | null;
    input: Prisma.JsonValue;
  }>,
): Promise<string[] | "all"> {
  const inputs = runs.filter(isTruncatedRosterRun).map((r) => {
    const parsed = jsonValueSchema.safeParse(r.input);
    return parsed.success ? parsed.data : null;
  });
  if (inputs.length === 0) return [];
  const competitors = await db.radarCompetitor.findMany({
    select: { id: true, linkedinUrl: true, linkedinUniversalName: true },
  });
  return truncatedCompetitorIds(inputs, competitors);
}

// Active reps missing from this roster scan, re-checked with the profile
// scraper. Only the competitors the scan covered (scan.competitorIds; empty =
// all), only when EVERY roster run SUCCEEDED (a failed run must never cause
// removals), never for competitors a TRUNCATED roster run searched (the Apify
// free plan caps the employees search at 25 per run: the people it did not
// return are not missing), and only for competitors that had at least one rep
// seen this scan (guards an empty search result) or for pinned reps.
export async function selectRecheckCandidates(
  scanId: string,
  now: Date,
): Promise<Array<{ id: string; linkedinUrl: string }>> {
  const scan = await db.radarScan.findUnique({
    where: { id: scanId },
    select: { id: true, kind: true, startedAt: true, competitorIds: true },
  });
  if (scan?.kind !== "roster") return [];
  // A scoped scan (one competitor's roster) says nothing about anyone else's
  // reps, pinned or not.
  const scopedTo = scan.competitorIds.length > 0 ? scan.competitorIds : null;

  const runs = await db.radarApifyRun.findMany({
    where: { scanId, purpose: { in: [...ROSTER_PURPOSES] } },
    select: {
      purpose: true,
      status: true,
      apifyStatus: true,
      error: true,
      input: true,
      competitorId: true,
    },
  });
  // A failed run must never cause removals. Runs are per competitor, so
  // only the competitors with a failed run lose their re-checks; a failed
  // run that names no competitor (older all-in-one runs) stops them all.
  const failed = runs.filter(
    (r) => !(r.status === "processed" && r.apifyStatus === "SUCCEEDED"),
  );
  if (runs.length === 0 || failed.some((r) => !r.competitorId)) {
    console.warn(
      `[radar] roster scan ${scanId}: not every roster run succeeded, no re-checks this week`,
    );
    return [];
  }
  const failedCompetitorIds = [
    ...new Set(failed.flatMap((r) => (r.competitorId ? [r.competitorId] : []))),
  ];
  if (failedCompetitorIds.length > 0) {
    console.warn(
      `[radar] roster scan ${scanId}: failed roster runs, no re-checks for ${failedCompetitorIds.length} competitors`,
    );
  }
  const truncatedOnly = await truncatedRosterCompetitors(runs);
  const truncated =
    truncatedOnly === "all"
      ? "all"
      : [...new Set([...truncatedOnly, ...failedCompetitorIds])];
  if (truncated === "all") {
    console.warn(
      `[radar] roster scan ${scanId}: a roster run was truncated, no re-checks this week`,
    );
    return [];
  }
  if (truncated.length > 0) {
    console.warn(
      `[radar] roster scan ${scanId}: truncated roster, no re-checks for ${truncated.length} competitors`,
    );
  }

  const seen = await db.radarRep.findMany({
    where: { lastSeenInRosterAt: { gte: scan.startedAt } },
    distinct: ["competitorId"],
    select: { competitorId: true },
  });
  const seenCompetitorIds = seen.map((r) => r.competitorId);

  const candidates = await db.radarRep.findMany({
    where: {
      status: "active",
      competitor: { active: true },
      ...(scopedTo || truncated.length > 0
        ? {
            competitorId: {
              ...(scopedTo ? { in: scopedTo } : {}),
              ...(truncated.length > 0 ? { notIn: truncated } : {}),
            },
          }
        : {}),
      OR: [
        { lastSeenInRosterAt: null },
        { lastSeenInRosterAt: { lt: scan.startedAt } },
      ],
      AND: [
        {
          OR: [
            ...(seenCompetitorIds.length > 0
              ? [{ competitorId: { in: seenCompetitorIds } }]
              : []),
            { pinned: true },
          ],
        },
      ],
    },
    orderBy: [
      { recheckRequestedAt: { sort: "asc", nulls: "first" } },
      { id: "asc" },
    ],
    take: RADAR_ROSTER.recheckMaxPerScan,
    select: { id: true, linkedinUrl: true },
  });
  if (candidates.length === 0) return [];

  await db.radarRep.updateMany({
    where: { id: { in: candidates.map((c) => c.id) } },
    data: { recheckRequestedAt: now },
  });
  return candidates;
}

// Maps re-check profiles back to reps: by originalQuery (the URL we sent),
// then by profile id, then by public identifier / profile URL.
export function matchRecheckProfiles(
  reps: ReadonlyArray<
    Pick<RepRow, "id" | "linkedinUrl" | "vanityUrl" | "linkedinProfileId">
  >,
  profiles: readonly NormalizedProfile[],
): Map<string, NormalizedProfile> {
  const out = new Map<string, NormalizedProfile>();
  const used = new Set<NormalizedProfile>();
  const take = (
    pred: (rep: (typeof reps)[number], p: NormalizedProfile) => boolean,
  ) => {
    for (const rep of reps) {
      if (out.has(rep.id)) continue;
      const hit = profiles.find((p) => !used.has(p) && pred(rep, p));
      if (hit) {
        out.set(rep.id, hit);
        used.add(hit);
      }
    }
  };
  take((rep, p) => sameProfileUrl(p.originalQuery, rep.linkedinUrl));
  take(
    (rep, p) =>
      rep.linkedinProfileId !== null &&
      p.linkedinProfileId === rep.linkedinProfileId,
  );
  take((rep, p) => {
    const slugs = [
      profileSlugFromUrl(rep.vanityUrl),
      profileSlugFromUrl(rep.linkedinUrl),
    ].filter((s): s is string => s !== null);
    return (
      (p.publicIdentifier !== null && slugs.includes(p.publicIdentifier)) ||
      sameProfileUrl(p.linkedinUrl, rep.linkedinUrl) ||
      sameProfileUrl(p.linkedinUrl, rep.vanityUrl)
    );
  });
  return out;
}

export type RecheckResult = {
  stillActive: number;
  departed: number;
  outOfScope: number;
  missed: number;
};

export async function applyRepRechecks(
  ctx: IngestCtx,
  a: {
    repIds: readonly string[];
    items: readonly JsonValue[];
    runSucceeded: boolean;
  },
): Promise<RecheckResult> {
  const result: RecheckResult = {
    stillActive: 0,
    departed: 0,
    outOfScope: 0,
    missed: 0,
  };
  if (a.repIds.length === 0) return result;

  const [reps, competitors] = await Promise.all([
    db.radarRep.findMany({
      where: { id: { in: [...a.repIds] } },
      select: REP_SELECT,
    }),
    loadCompetitorMatchers(),
  ]);
  const profiles = a.items.flatMap((raw) => {
    const parsed = normalizeProfileItem(raw);
    return parsed.ok ? [parsed.value] : [];
  });
  const byRep = matchRecheckProfiles(reps, profiles);

  const updates: PendingUpdate[] = [];
  const missedIds: string[] = [];
  const now = ctx.now;

  for (const row of reps) {
    const snapshot = toRepSnapshot(row);
    const profile = byRep.get(row.id) ?? null;
    let input: {
      atCompetitor: boolean;
      title: string | null;
      currentCompanyName: string | null;
    } | null = null;
    if (profile) {
      const atCompetitor = profile.currentPositions.find(
        (p) => matchCompetitor(p.company, competitors)?.id === row.competitorId,
      );
      const first = profile.currentPositions[0];
      input = atCompetitor
        ? {
            atCompetitor: true,
            title: atCompetitor.title,
            currentCompanyName: atCompetitor.company.name,
          }
        : {
            atCompetitor: false,
            title: first?.title ?? null,
            currentCompanyName: first?.company.name ?? null,
          };
    }
    const decision = decideRecheckOutcome(snapshot, input, now);
    if (decision.missed) {
      result.missed += 1;
      missedIds.push(row.id);
      continue;
    }
    if (snapshot.status !== "active") continue; // changed since planning (e.g. removed)

    const data = decisionData(snapshot, decision, now);
    data.recheckRequestedAt = null;
    data.recheckMisses = 0;
    if (decision.update.status === undefined) data.lastSeenInRosterAt = now;
    updates.push({
      repId: row.id,
      competitorId: row.competitorId,
      where: repFence(row),
      data,
      events: decision.events,
    });
  }

  // A failed run proves nothing about the profiles it did not return.
  if (missedIds.length > 0 && a.runSucceeded) {
    await db.radarRep.updateMany({
      where: { id: { in: missedIds }, status: "active" },
      data: { recheckMisses: { increment: 1 } },
    });
  }

  const applied = await applyUpdates(updates, {
    source: "auto",
    actorEmail: null,
    scanId: ctx.scanId,
    at: now,
  });
  for (const u of applied) {
    if (u.data.status === "departed") result.departed += 1;
    else if (u.data.status === "out_of_scope") result.outOfScope += 1;
    else result.stillActive += 1;
  }

  // The scraper returns the member id and vanity slug: learn them, so the
  // next roster refresh matches a manually added rep instead of creating a
  // duplicate under the URN URL (and fold in a duplicate that already exists).
  for (const row of reps) {
    const profile = byRep.get(row.id);
    if (profile) await learnRecheckIdentity(row, profile);
  }
  return result;
}

async function learnRecheckIdentity(
  rep: Pick<RepRow, "id" | "linkedinProfileId" | "vanityUrl" | "pinned">,
  profile: NormalizedProfile,
): Promise<void> {
  const profileId = profile.linkedinProfileId;
  if (!rep.linkedinProfileId && profileId) {
    const holder = await db.radarRep.findUnique({
      where: { linkedinProfileId: profileId },
      select: { id: true },
    });
    if (!holder) {
      await setRepIdentity(rep.id, { linkedinProfileId: profileId });
    } else if (holder.id !== rep.id && rep.pinned) {
      await mergeDuplicateRep(rep.id, holder.id);
    }
  }
  const slug = profile.publicIdentifier;
  if (!rep.vanityUrl && slug && isSafeLinkedinSlug(slug)) {
    await setRepIdentity(rep.id, { vanityUrl: canonicalProfileUrl(slug) });
  }
}

// Sets one identity column only while it is still empty; a value already
// used by another rep is left alone.
async function setRepIdentity(
  repId: string,
  value: { linkedinProfileId: string } | { vanityUrl: string },
): Promise<void> {
  const where: Prisma.RadarRepWhereInput =
    "linkedinProfileId" in value
      ? { id: repId, linkedinProfileId: null }
      : { id: repId, vanityUrl: null };
  try {
    await db.radarRep.updateMany({ where, data: value });
  } catch (error) {
    if (!(error instanceof Error) || !isUniqueViolation(error)) throw error;
  }
}

// Folds an unpinned roster duplicate (`dropId`, created under the member's
// URN URL) into the pinned, manually added rep `keepId`: signals and events
// are re-pointed (a signal both rows hold is kept once, preferring a copy
// already posted to Slack), the duplicate is deleted and its member id moves
// to the manual rep. Returns false when the duplicate is pinned or gone.
export async function mergeDuplicateRep(
  keepId: string,
  dropId: string,
): Promise<boolean> {
  return db.$transaction(
    async (tx) => {
      const drop = await tx.radarRep.findUnique({
        where: { id: dropId },
        select: {
          pinned: true,
          linkedinProfileId: true,
          lastSeenInRosterAt: true,
        },
      });
      if (!drop || drop.pinned) return false;

      const dropSignals = await tx.radarSignal.findMany({
        where: { repId: dropId },
        select: { id: true, kind: true, externalId: true, publishedAt: true },
      });
      const keepSignals = dropSignals.length
        ? await tx.radarSignal.findMany({
            where: {
              repId: keepId,
              externalId: { in: dropSignals.map((s) => s.externalId) },
            },
            select: {
              id: true,
              kind: true,
              externalId: true,
              publishedAt: true,
            },
          })
        : [];
      const remove: string[] = [];
      for (const d of dropSignals) {
        const k = keepSignals.find(
          (s) => s.kind === d.kind && s.externalId === d.externalId,
        );
        if (!k) continue;
        remove.push(d.publishedAt && !k.publishedAt ? k.id : d.id);
      }
      if (remove.length > 0) {
        await tx.radarSignal.deleteMany({ where: { id: { in: remove } } });
      }
      await tx.radarSignal.updateMany({
        where: { repId: dropId },
        data: { repId: keepId },
      });
      await tx.radarRepEvent.updateMany({
        where: { repId: dropId },
        data: { repId: keepId },
      });
      await tx.radarRepMonitor.deleteMany({ where: { repId: dropId } });
      await tx.radarRep.delete({ where: { id: dropId } });
      await tx.radarRep.updateMany({
        where: { id: keepId, linkedinProfileId: null },
        data: {
          linkedinProfileId: drop.linkedinProfileId,
          ...(drop.lastSeenInRosterAt
            ? { lastSeenInRosterAt: drop.lastSeenInRosterAt }
            : {}),
        },
      });
      console.warn(`[radar] merged duplicate rep ${dropId} into ${keepId}`);
      return true;
    },
    { timeout: TX_TIMEOUT_MS },
  );
}

// ---- Roster digest (section 7.3) ----

const ROLE_VALUED: Partial<
  Record<RepEventType, { from: boolean; to: boolean }>
> = {
  joined: { from: false, to: true },
  role_changed: { from: true, to: true },
  out_of_scope: { from: true, to: false },
};

function roleLabelOf(value: string | null): string | null {
  const role = parseRole(value);
  return role ? TRACKED_ROLE_LABELS[role] : null;
}

function displayValue(value: string | null, isRole: boolean): string | null {
  if (!isRole || value === null) return value;
  return roleLabelOf(value) ?? value;
}

// RadarRepEvent stores "ceo" / "not_ceo"; the roster builder reads a CEO
// change's toValue as a boolean-ish string ("false" = no longer CEO).
function ceoDisplayValue(value: string | null): string | null {
  if (value === CEO_EVENT_VALUES.ceo) return "true";
  if (value === CEO_EVENT_VALUES.notCeo) return "false";
  return value;
}

// A roster scan scoped to competitors (added in Settings or by the agent)
// reports each one added in the last day with what its first roster found.
async function loadNewCompetitors(
  competitorIds: readonly string[],
  until: Date,
): Promise<NewCompetitorItem[]> {
  if (competitorIds.length === 0) return [];
  const added = await db.radarCompetitor.findMany({
    where: {
      id: { in: [...competitorIds] },
      source: { in: ["manual", "agent"] },
      createdAt: {
        gte: new Date(
          until.getTime() - RADAR_ROSTER.newCompetitorHours * 3_600_000,
        ),
      },
    },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });
  if (added.length === 0) return [];
  const ids = added.map((c) => c.id);
  const [reps, categories] = await Promise.all([
    db.radarRep.findMany({
      where: { competitorId: { in: ids }, status: "active" },
      select: { competitorId: true, role: true, isCeo: true },
    }),
    categoriesByCompetitor(ids),
  ]);
  return added.map((c) => {
    const own = reps.filter((r) => r.competitorId === c.id);
    return {
      name: c.name,
      categories: (categories.get(c.id) ?? []).map((k) => k.label),
      reps: own.length,
      ceos: own.filter((r) => r.isCeo || r.role === "ceo_founder").length,
    };
  });
}

// Builds the roster scan's Slack notice parts: this scan's automatic events
// plus manual changes since the previous roster scan whose digest was built
// AND sent (error null or Apify's plan refusal, noticeSentAt set): a scan
// skipped for budget gets the plain notice, so its week's manual changes roll
// into the next digest.
// Events are grouped under the competitor recorded on the event (a move shows
// "departed" under the old competitor), falling back to the rep's current
// one for events written before that column existed. Deterministic for a
// terminal scan (events up to completedAt), so publishScanNotice can resume
// by part index.
export async function buildRosterDigestParts(
  scanId: string,
): Promise<SlackMessage[]> {
  const scan = await db.radarScan.findUnique({
    where: { id: scanId },
    select: {
      id: true,
      kind: true,
      startedAt: true,
      completedAt: true,
      competitorIds: true,
    },
  });
  if (scan?.kind !== "roster") return [];
  const until = scan.completedAt ?? new Date();

  const previous = await db.radarScan.findFirst({
    where: {
      kind: "roster",
      id: { not: scan.id },
      // Scans that got a digest: no error, or only Apify's plan refusal.
      OR: [{ error: null }, { error: { startsWith: APIFY_PLAN_LIMIT } }],
      noticeSentAt: { not: null },
      completedAt: { lt: until },
    },
    orderBy: { completedAt: "desc" },
    select: { completedAt: true },
  });

  const events = await db.radarRepEvent.findMany({
    where: {
      OR: [
        { scanId: scan.id, source: "auto" },
        {
          source: "manual",
          at: {
            ...(previous?.completedAt ? { gt: previous.completedAt } : {}),
            lte: until,
          },
        },
      ],
    },
    orderBy: [{ at: "asc" }, { id: "asc" }],
    select: {
      type: true,
      fromValue: true,
      toValue: true,
      source: true,
      actorEmail: true,
      competitor: { select: { name: true } },
      rep: {
        select: {
          name: true,
          role: true,
          linkedinUrl: true,
          vanityUrl: true,
          competitor: { select: { name: true } },
        },
      },
    },
  });

  const changes: RosterChangeItem[] = events.flatMap((e) => {
    const type = parseEventType(e.type);
    if (!type) return [];
    const valued = ROLE_VALUED[type];
    return [
      {
        type,
        name: e.rep.name,
        // The role at the time: joined records it in toValue.
        roleLabel:
          (type === "joined" ? roleLabelOf(e.toValue) : null) ??
          roleLabelOf(e.rep.role),
        competitorName: e.competitor?.name ?? e.rep.competitor.name,
        linkedinUrl: e.rep.vanityUrl ?? e.rep.linkedinUrl,
        fromValue:
          type === "ceo_changed"
            ? ceoDisplayValue(e.fromValue)
            : displayValue(e.fromValue, valued?.from ?? false),
        toValue:
          type === "ceo_changed"
            ? ceoDisplayValue(e.toValue)
            : displayValue(e.toValue, valued?.to ?? false),
        source: e.source === "manual" ? "manual" : "auto",
        actorEmail: e.actorEmail,
      },
    ];
  });

  const [competitorCounts, runsFailed, rosterRuns, newCompetitors] =
    await Promise.all([
      db.radarCompetitor.findMany({
        where: { active: true },
        orderBy: { name: "asc" },
        select: {
          name: true,
          _count: { select: { reps: { where: { status: "active" } } } },
        },
      }),
      db.radarApifyRun.count({
        where: {
          scanId: scan.id,
          purpose: { in: [...ROSTER_PURPOSES] },
          NOT: { status: "processed", apifyStatus: "SUCCEEDED" },
        },
      }),
      db.radarApifyRun.findMany({
        where: { scanId: scan.id, purpose: { in: [...ROSTER_PURPOSES] } },
        select: {
          purpose: true,
          status: true,
          error: true,
          itemCount: true,
          maxItems: true,
          totalAvailable: true,
          apifyRunId: true,
        },
      }),
      loadNewCompetitors(scan.competitorIds, until),
    ]);

  return buildRosterMessages({
    changes,
    activeByCompetitor: competitorCounts.map((c) => ({
      name: c.name,
      active: c._count.reps,
    })),
    runsFailed,
    runsTotal: rosterRuns.length,
    planRefusedRuns: countPlanRefusedRuns(rosterRuns),
    newCompetitors,
    truncation: summarizeRosterTruncation(rosterRuns),
    scanLabel: rosterSlot(scan.startedAt).label,
    dashboardUrl: radarDashboardUrl({ view: "reps" }),
  });
}
