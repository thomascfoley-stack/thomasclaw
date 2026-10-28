import "server-only";

import type { Prisma } from "~/generated/prisma/client";
import { db } from "~/server/clients/db";
import {
  RADAR_CEO_LEADS,
  RADAR_TIER_RULES,
  TRACKED_ROLE_LABELS,
} from "./config";
import { selectPersonsToEnrich } from "./enrich";
import { resolvePendingSignals } from "./ingest";
import { shortPersonName } from "./linkedin";
import {
  planDigRuns,
  planEnrichmentRuns,
  type DigCompetitor,
  type PlannableRep,
} from "./plan";
import {
  createRunRows,
  errorMessage,
  startPendingRuns,
  type Deadline,
} from "./runs";
import {
  getRadarSettings,
  monitoredRolesOf,
  monthToDateUsd,
  type RadarSettingsRow,
} from "./settings";
import { runQualityStage } from "./quality";
import { liveLeadWhere } from "./tiers";
import {
  COUNTED_SIGNAL_WHERE,
  CEO_LEAD_STATUSES,
  DIG_PURPOSES,
  TERMINAL_RUN_STATUSES,
  trackedRoleSchema,
  type CeoLeadStatus,
  type DigSkipReason,
} from "./types";

// CEO lead + dig (docs/competitor-radar.md 4.8).
//
// A competitor CEO's reaction or comment on a PERSON's post, whose author
// works at a resolved prospect company, opens (or refreshes) a lead for
// (competitor, company). It never makes the company Super by itself. The
// lead is CORROBORATED when any non-CEO rep of the same competitor engaged
// with any person at that company within corroborationWindowDays:
//   (a) already-stored signals are checked first (every scan);
//   (b) a new lead with nothing stored triggers a DIG in the same activity
//       scan: a deeper Apify pull of that competitor's monitored non-CEO
//       reps, ingested through the normal path (rows stored like baseline
//       rows), then the dig's new authors are enriched and (a) runs again
//       in finalize.
// Corroborated -> Super (recomputeTiers) -> the usual escalation alert.
// Not corroborated -> none_found: watched (re-checked every scan, no more
// dig spend) until expiresAt. A corroborated lead is re-checked too: when no
// rep engagement is left inside the window it goes back to none_found.
// expiresAt never passes ceoActedAt + the 30-day tier window, so a lead is
// watched exactly while it can make the company Super. Every write is a
// conditional update on the status that was read, so duplicate
// webhooks/ticks/advancers are harmless.

const DAY_MS = 86_400_000;
const TERMINAL_SCAN: readonly string[] = ["completed", "partial", "failed"];

type LeadSignalLike = {
  repIsCeo: boolean;
  authorType: string;
  authorPersonId: string | null;
  companyId: string | null;
  status: string;
  qualityVerdict: string | null;
};

// Filter shared by lead triggers and corroborating engagements: the row
// counts (ready AND judged "signal", docs/competitor-radar.md 4.9). Every
// exclusion (non-technical author, self, colleague, competitor/HydraDB
// author, unresolved, company page, before the rep joined, noise), a row
// still pending enrichment and a row not (yet) judged signal never count.
export function countsForCeoLead(s: LeadSignalLike): boolean {
  if (s.authorType !== "person" || !s.authorPersonId || !s.companyId) {
    return false;
  }
  return s.status === "ready" && s.qualityVerdict === "signal";
}

// A lead trigger: the rep was the competitor's CEO when the signal was
// ingested, and the post's author is a person at a NON-excluded company
// (not a competitor, HydraDB or an investor: those are excluded as
// author_at_competitor / author_at_hydradb / non_technical_author, so the
// company's own exclusion is checked too).
export function isCeoLeadTrigger(
  s: LeadSignalLike,
  companyExcludedAs: string | null | undefined,
): boolean {
  return s.repIsCeo && countsForCeoLead(s) && companyExcludedAs === null;
}

// "Pinecone CEO + AE Jane D. engaged here" (the Super tier reason).
export function corroborationReason(
  competitorName: string,
  reps: ReadonlyArray<{ name: string; roleLabel: string | null }>,
): string {
  const first = reps[0];
  if (!first)
    return `${competitorName} CEO + a ${competitorName} rep engaged here`;
  const who = [first.roleLabel, shortPersonName(first.name) ?? first.name]
    .filter((p): p is string => !!p)
    .join(" ");
  const more = reps.length - 1;
  const tail =
    more > 0 ? ` and ${more} more ${more === 1 ? "rep" : "reps"}` : "";
  return `${competitorName} CEO + ${who}${tail} engaged here`;
}

function parseLeadStatus(value: string): CeoLeadStatus | null {
  return CEO_LEAD_STATUSES.find((s) => s === value) ?? null;
}

function unique<T>(values: Iterable<T | null | undefined>): T[] {
  const out = new Set<T>();
  for (const v of values) if (v !== null && v !== undefined) out.add(v);
  return [...out];
}

const TIER_WINDOW_MS = RADAR_TIER_RULES.windowDays * DAY_MS;

// End of a lead's watch: watchDays from now, but never past the end of the
// CEO engagement's tier window. recomputeTiers counts a corroborated lead
// only while ceoActedAt is inside that window, so a lead watched (and
// corroborated) later could never make the company Super.
export function leadExpiresAt(ceoActedAt: Date, now: Date): Date {
  return new Date(
    Math.min(
      now.getTime() + RADAR_CEO_LEADS.watchDays * DAY_MS,
      ceoActedAt.getTime() + TIER_WINDOW_MS,
    ),
  );
}

// A dig run "completed" when it SUCCEEDED or stored anything before it
// failed (timed out, aborted or stopped on an Apify plan limit after
// readAndIngest): its rows are stored, so re-digging would pay twice for
// them. Only runs that failed before producing data are retried.
export function digRunProducedData(r: {
  status: string;
  itemCount: number;
}): boolean {
  return r.status === "processed" || r.itemCount > 0;
}

function pairKey(competitorId: string, companyId: string): string {
  return `${competitorId}|${companyId}`;
}

// ---- 1. open / refresh / reopen leads from CEO signals ----

export type SyncCeoLeadsResult = {
  created: number;
  reopened: number;
  refreshed: number;
};

export async function syncCeoLeads(a: {
  now: Date;
  scanId: string | null;
}): Promise<SyncCeoLeadsResult> {
  const out: SyncCeoLeadsResult = { created: 0, reopened: 0, refreshed: 0 };
  // Older CEO engagements can no longer make a company Super (tier window).
  const cutoff = new Date(a.now.getTime() - TIER_WINDOW_MS);
  const signals = await db.radarSignal.findMany({
    where: {
      repIsCeo: true,
      authorType: "person",
      authorPersonId: { not: null },
      companyId: { not: null },
      ...COUNTED_SIGNAL_WHERE,
      actedAt: { gt: cutoff, lte: a.now },
      firstSeenAt: { lte: a.now },
    },
    select: {
      id: true,
      repId: true,
      competitorId: true,
      companyId: true,
      actedAt: true,
      repIsCeo: true,
      authorType: true,
      authorPersonId: true,
      status: true,
      qualityVerdict: true,
    },
  });
  if (signals.length === 0) return out;

  const companies = new Map(
    (
      await db.radarCompany.findMany({
        where: { id: { in: unique(signals.map((s) => s.companyId)) } },
        select: { id: true, excludedAs: true, markedAs: true },
      })
    ).map((c) => [c.id, c.excludedAs ?? (c.markedAs ? "marked" : null)]),
  );

  // Newest trigger per (competitor, company).
  const newest = new Map<string, (typeof signals)[number]>();
  for (const s of signals) {
    if (!s.companyId) continue;
    if (!isCeoLeadTrigger(s, companies.get(s.companyId))) continue;
    const key = pairKey(s.competitorId, s.companyId);
    const cur = newest.get(key);
    if (
      !cur ||
      s.actedAt.getTime() > cur.actedAt.getTime() ||
      (s.actedAt.getTime() === cur.actedAt.getTime() && s.id < cur.id)
    ) {
      newest.set(key, s);
    }
  }
  if (newest.size === 0) return out;

  const triggers = [...newest.values()];
  const existing = await db.radarCeoLead.findMany({
    where: {
      competitorId: { in: unique(triggers.map((t) => t.competitorId)) },
      companyId: { in: unique(triggers.map((t) => t.companyId)) },
    },
    select: {
      id: true,
      competitorId: true,
      companyId: true,
      status: true,
      ceoActedAt: true,
      expiresAt: true,
      digSkipReason: true,
    },
  });
  const byPair = new Map(
    existing.map((l) => [pairKey(l.competitorId, l.companyId), l]),
  );

  const fresh = triggers.filter(
    (t) => t.companyId && !byPair.has(pairKey(t.competitorId, t.companyId)),
  );
  if (fresh.length > 0) {
    const res = await db.radarCeoLead.createMany({
      data: fresh.flatMap((t) =>
        t.companyId
          ? [
              {
                competitorId: t.competitorId,
                companyId: t.companyId,
                ceoRepId: t.repId,
                triggeringSignalId: t.id,
                ceoActedAt: t.actedAt,
                status: "queued",
                statusChangedAt: a.now,
                firstSeenAt: a.now,
                firstSeenScanId: a.scanId,
                expiresAt: leadExpiresAt(t.actedAt, a.now),
              },
            ]
          : [],
      ),
      skipDuplicates: true,
    });
    out.created = res.count;
  }

  for (const t of triggers) {
    if (!t.companyId) continue;
    const lead = byPair.get(pairKey(t.competitorId, t.companyId));
    if (!lead) continue;
    // A lead retired only because its trigger was judged noise comes back
    // as soon as a CEO engagement of the pair counts again, even the same
    // one (a re-check or a late verdict flipped it back).
    const retiredForNoise =
      parseLeadStatus(lead.status) === "expired" &&
      lead.digSkipReason === "trigger_noise";
    if (!retiredForNoise && t.actedAt.getTime() <= lead.ceoActedAt.getTime()) {
      continue;
    }
    if (parseLeadStatus(lead.status) === "expired") {
      // A newer CEO engagement after the watch ended: a new lead. lastDigAt
      // survives, so digCooldownDays still applies.
      const res = await db.radarCeoLead.updateMany({
        where: { id: lead.id, status: "expired", ceoActedAt: lead.ceoActedAt },
        data: {
          status: "queued",
          statusChangedAt: a.now,
          ceoRepId: t.repId,
          triggeringSignalId: t.id,
          ceoActedAt: t.actedAt,
          firstSeenAt: a.now,
          firstSeenScanId: a.scanId,
          expiresAt: leadExpiresAt(t.actedAt, a.now),
          lastEvaluatedAt: null,
          digScanId: null,
          digRunIds: [],
          digStartedAt: null,
          digCompletedAt: null,
          digAttempts: 0,
          digSkipReason: null,
          repsChecked: 0,
          corroboratingSignalIds: [],
          corroboratedAt: null,
          tierReason: null,
          announcedStatus: null,
        },
      });
      out.reopened += res.count;
      continue;
    }
    // Same lead, newer CEO engagement: refresh the trigger and extend the
    // watch. The status is untouched (no new dig spend); a corroborated
    // lead is re-checked against the window by evaluateCeoLeads.
    const res = await db.radarCeoLead.updateMany({
      where: { id: lead.id, ceoActedAt: lead.ceoActedAt },
      data: {
        ceoRepId: t.repId,
        triggeringSignalId: t.id,
        ceoActedAt: t.actedAt,
        expiresAt: leadExpiresAt(t.actedAt, a.now),
      },
    });
    out.refreshed += res.count;
  }
  return out;
}

// A trigger is definitively out once it was excluded (noise or any other
// reason), deleted, or is not a CEO engagement of a person at a company. A
// trigger that is ready but not judged yet (null) or "unjudged" (judge
// down, over budget, out of time) is NOT out: the lead waits for its
// verdict (it cannot be posted or make Super meanwhile, see
// triggerCountsWhere and loadCeoLeadItems).
type TriggerRow = {
  id: string;
  repIsCeo: boolean;
  authorType: string;
  authorPersonId: string | null;
  companyId: string | null;
  status: string;
  qualityVerdict: string | null;
};
function triggerIsOut(t: TriggerRow | undefined): boolean {
  if (!t) return true;
  if (!t.repIsCeo || t.authorType !== "person") return true;
  if (!t.authorPersonId || !t.companyId) return true;
  if (t.status !== "ready") return true;
  return (
    t.qualityVerdict !== null &&
    t.qualityVerdict !== "unjudged" &&
    t.qualityVerdict !== "signal"
  );
}

async function loadTriggers(
  ids: ReadonlyArray<string | null>,
): Promise<Map<string, TriggerRow>> {
  const wanted = unique(ids);
  if (wanted.length === 0) return new Map();
  const rows = await db.radarSignal.findMany({
    where: { id: { in: wanted } },
    select: {
      id: true,
      repIsCeo: true,
      authorType: true,
      authorPersonId: true,
      companyId: true,
      status: true,
      qualityVerdict: true,
    },
  });
  return new Map(rows.map((r) => [r.id, r]));
}

// A lead whose triggering CEO engagement is definitively out (judged noise
// by the quality stage or a re-check, 4.9) is re-pointed at the pair's
// newest counted CEO engagement inside the tier window, or expired (marked
// "trigger_noise", so syncCeoLeads reopens it if the trigger counts again)
// when there is none. Digging leads are left to their dig (evaluateCeoLeads
// never corroborates one whose trigger is out). Returns [repointed,
// expired].
export async function retireUncountedCeoLeads(
  now: Date,
): Promise<{ repointed: number; expired: number }> {
  const out = { repointed: 0, expired: 0 };
  const leads = await db.radarCeoLead.findMany({
    where: {
      status: { in: ["queued", "none_found", "corroborated"] },
      triggeringSignalId: { not: null },
    },
    select: {
      id: true,
      status: true,
      competitorId: true,
      companyId: true,
      ceoActedAt: true,
      triggeringSignalId: true,
    },
  });
  if (leads.length === 0) return out;
  const triggers = await loadTriggers(leads.map((l) => l.triggeringSignalId));
  const stale = leads.filter(
    (l) =>
      l.triggeringSignalId !== null &&
      triggerIsOut(triggers.get(l.triggeringSignalId)),
  );
  if (stale.length === 0) return out;

  const cutoff = new Date(now.getTime() - TIER_WINDOW_MS);
  const replacements = await db.radarSignal.findMany({
    where: {
      repIsCeo: true,
      authorType: "person",
      authorPersonId: { not: null },
      competitorId: { in: unique(stale.map((l) => l.competitorId)) },
      companyId: { in: unique(stale.map((l) => l.companyId)) },
      ...COUNTED_SIGNAL_WHERE,
      actedAt: { gt: cutoff, lte: now },
    },
    orderBy: [{ actedAt: "desc" }, { id: "asc" }],
    select: {
      id: true,
      repId: true,
      competitorId: true,
      companyId: true,
      actedAt: true,
    },
  });
  for (const lead of stale) {
    const next = replacements.find(
      (r) =>
        r.competitorId === lead.competitorId && r.companyId === lead.companyId,
    );
    const guard = {
      id: lead.id,
      status: lead.status,
      triggeringSignalId: lead.triggeringSignalId,
    };
    if (next) {
      const res = await db.radarCeoLead.updateMany({
        where: guard,
        data: {
          ceoRepId: next.repId,
          triggeringSignalId: next.id,
          ceoActedAt: next.actedAt,
          expiresAt: leadExpiresAt(next.actedAt, now),
        },
      });
      out.repointed += res.count;
    } else {
      const res = await db.radarCeoLead.updateMany({
        where: guard,
        data: {
          status: "expired",
          statusChangedAt: now,
          digSkipReason: "trigger_noise",
        },
      });
      out.expired += res.count;
    }
  }
  return out;
}

// ---- reps a dig (or the stored-signal check) covers ----

// Active, monitored (role switched on, or pinned), non-CEO reps.
async function loadNonCeoReps(
  competitorIds: readonly string[],
  settings: RadarSettingsRow,
): Promise<Map<string, PlannableRep[]>> {
  const out = new Map<string, PlannableRep[]>();
  if (competitorIds.length === 0) return out;
  const roles = monitoredRolesOf(settings);
  // Paused competitors (no longer in config) are not dug, like activity scans.
  const active = await db.radarCompetitor.findMany({
    where: { id: { in: [...competitorIds] }, active: true },
    select: { id: true },
  });
  const reps = await db.radarRep.findMany({
    where: {
      competitorId: { in: active.map((c) => c.id) },
      status: "active",
      isCeo: false,
      OR: [{ pinned: true }, { role: { in: roles } }],
    },
    select: {
      id: true,
      competitorId: true,
      linkedinUrl: true,
      role: true,
      pinned: true,
      lastSignalAt: true,
    },
  });
  for (const r of reps) {
    const role = trackedRoleSchema.safeParse(r.role);
    const list = out.get(r.competitorId) ?? [];
    list.push({
      id: r.id,
      linkedinUrl: r.linkedinUrl,
      role: role.success ? role.data : null,
      pinned: r.pinned,
      lastSignalAt: r.lastSignalAt,
      monitors: {},
    });
    out.set(r.competitorId, list);
  }
  return out;
}

// ---- 2. evaluate leads against stored signals ----

const LEAD_SELECT = {
  id: true,
  competitorId: true,
  companyId: true,
  ceoRepId: true,
  status: true,
  ceoActedAt: true,
  expiresAt: true,
  digScanId: true,
  digRunIds: true,
  digAttempts: true,
  repsChecked: true,
  triggeringSignalId: true,
} satisfies Prisma.RadarCeoLeadSelect;

export type EvaluateCeoLeadsResult = {
  corroborated: number;
  noneFound: number;
  requeued: number;
  // Corroborated leads with no rep engagement left inside the window.
  lapsed: number;
};

// Digging leads are completed when their dig scan is finalizing (scanId) or
// already terminal (a crashed or reaped scan). queued, none_found and
// corroborated leads inside their watch are re-checked: a corroborated lead
// whose rep engagements all left corroborationWindowDays goes back to
// none_found (no longer Super), and is corroborated again if a newer one
// arrives.
export async function evaluateCeoLeads(a: {
  now: Date;
  settings: RadarSettingsRow;
  finalizingScanId?: string;
}): Promise<EvaluateCeoLeadsResult> {
  const out: EvaluateCeoLeadsResult = {
    corroborated: 0,
    noneFound: 0,
    requeued: 0,
    lapsed: 0,
  };
  const rows = await db.radarCeoLead.findMany({
    where: {
      OR: [
        {
          status: { in: ["queued", "none_found", "corroborated"] },
          ...liveLeadWhere(a.now),
        },
        { status: "digging" },
      ],
    },
    select: LEAD_SELECT,
  });
  if (rows.length === 0) return out;

  // Which digging leads have a finished dig.
  const digScanIds = unique(
    rows.filter((r) => r.status === "digging").map((r) => r.digScanId),
  );
  const terminalScans = new Set<string>();
  if (digScanIds.length > 0) {
    const scans = await db.radarScan.findMany({
      where: { id: { in: digScanIds } },
      select: { id: true, status: true },
    });
    for (const s of scans) {
      if (s.id === a.finalizingScanId || TERMINAL_SCAN.includes(s.status)) {
        terminalScans.add(s.id);
      }
    }
  }
  const leads = rows.filter(
    (r) =>
      r.status !== "digging" ||
      (r.digScanId !== null && terminalScans.has(r.digScanId)),
  );
  if (leads.length === 0) return out;

  // Candidate corroborating engagements: non-CEO reps, any person at the
  // lead's company, inside the corroboration window.
  const windowStart = new Date(
    a.now.getTime() - a.settings.corroborationWindowDays * DAY_MS,
  );
  const candidates = (
    await db.radarSignal.findMany({
      where: {
        companyId: { in: unique(leads.map((l) => l.companyId)) },
        competitorId: { in: unique(leads.map((l) => l.competitorId)) },
        repIsCeo: false,
        authorType: "person",
        authorPersonId: { not: null },
        ...COUNTED_SIGNAL_WHERE,
        actedAt: { gt: windowStart, lte: a.now },
        firstSeenAt: { lte: a.now },
      },
      orderBy: [{ actedAt: "desc" }, { id: "asc" }],
      select: {
        id: true,
        repId: true,
        competitorId: true,
        companyId: true,
        repIsCeo: true,
        authorType: true,
        authorPersonId: true,
        status: true,
        qualityVerdict: true,
      },
    })
  ).filter(countsForCeoLead);

  const [reps, competitors, digRuns, storedReps] = await Promise.all([
    db.radarRep.findMany({
      where: { id: { in: unique(candidates.map((c) => c.repId)) } },
      select: { id: true, name: true, role: true },
    }),
    db.radarCompetitor.findMany({ select: { id: true, name: true } }),
    db.radarApifyRun.findMany({
      where: {
        id: {
          in: leads
            .filter((l) => l.status === "digging")
            .flatMap((l) => l.digRunIds),
        },
      },
      select: { id: true, status: true, repIds: true, itemCount: true },
    }),
    loadNonCeoReps(unique(leads.map((l) => l.competitorId)), a.settings),
  ]);
  const repById = new Map(reps.map((r) => [r.id, r]));
  const competitorName = new Map(competitors.map((c) => [c.id, c.name]));
  const runById = new Map(digRuns.map((r) => [r.id, r]));
  const triggers = await loadTriggers(leads.map((l) => l.triggeringSignalId));

  for (const lead of leads) {
    const status = parseLeadStatus(lead.status);
    if (!status) continue;
    // A lead whose trigger turned out to be noise (e.g. judged after its
    // dig started) is never corroborated; retireUncountedCeoLeads expires
    // or re-points it.
    const triggerOut =
      lead.triggeringSignalId !== null &&
      triggerIsOut(triggers.get(lead.triggeringSignalId));
    const matches = triggerOut
      ? []
      : candidates.filter(
          (c) =>
            c.competitorId === lead.competitorId &&
            c.companyId === lead.companyId &&
            c.repId !== lead.ceoRepId,
        );
    const runs = lead.digRunIds
      .map((id) => runById.get(id))
      .filter((r): r is NonNullable<typeof r> => !!r);
    const completedRuns = runs.filter(digRunProducedData);
    const dugReps = unique(completedRuns.flatMap((r) => r.repIds)).length;
    const storedCount = storedReps.get(lead.competitorId)?.length ?? 0;

    if (matches.length > 0) {
      const name = competitorName.get(lead.competitorId) ?? "Competitor";
      const distinctReps = unique(matches.map((m) => m.repId)).map((id) => {
        const rep = repById.get(id);
        const role = trackedRoleSchema.safeParse(rep?.role);
        return {
          name: rep?.name ?? "a rep",
          roleLabel: role.success ? TRACKED_ROLE_LABELS[role.data] : null,
        };
      });
      const signalIds = matches
        .slice(0, RADAR_CEO_LEADS.maxCorroboratingSignals)
        .map((m) => m.id);
      const reason = corroborationReason(name, distinctReps);
      if (status === "corroborated") {
        // Still corroborated: keep the evidence current (the oldest rep
        // engagements leave the window, newer ones arrive).
        await db.radarCeoLead.updateMany({
          where: { id: lead.id, status: "corroborated" },
          data: {
            lastEvaluatedAt: a.now,
            corroboratingSignalIds: signalIds,
            tierReason: reason,
            repsChecked: Math.max(lead.repsChecked, storedCount),
          },
        });
        continue;
      }
      const res = await db.radarCeoLead.updateMany({
        where: { id: lead.id, status: lead.status },
        data: {
          status: "corroborated",
          statusChangedAt: a.now,
          corroboratedAt: a.now,
          lastEvaluatedAt: a.now,
          corroboratingSignalIds: signalIds,
          tierReason: reason,
          repsChecked: Math.max(
            lead.repsChecked,
            status === "digging" ? dugReps : storedCount,
          ),
          ...(status === "digging"
            ? { digCompletedAt: a.now, digSkipReason: null }
            : {}),
        },
      });
      out.corroborated += res.count;
      continue;
    }

    if (status === "corroborated") {
      // Every corroborating rep engagement is now older than the window:
      // no longer Super. Watched like any none_found lead (no dig spend).
      const res = await db.radarCeoLead.updateMany({
        where: { id: lead.id, status: "corroborated" },
        data: {
          status: "none_found",
          statusChangedAt: a.now,
          lastEvaluatedAt: a.now,
          corroboratingSignalIds: [],
          corroboratedAt: null,
          tierReason: null,
          repsChecked: Math.max(lead.repsChecked, storedCount),
        },
      });
      out.lapsed += res.count;
      continue;
    }

    if (status === "digging") {
      const anyCompleted = completedRuns.length > 0;
      const allTerminal = runs.every((r) =>
        (TERMINAL_RUN_STATUSES as readonly string[]).includes(r.status),
      );
      if (!anyCompleted && allTerminal) {
        // Every run failed before producing any data: retry on a later
        // scan, without holding the cooldown, up to maxDigAttempts.
        const retry = lead.digAttempts < RADAR_CEO_LEADS.maxDigAttempts;
        const res = await db.radarCeoLead.updateMany({
          where: { id: lead.id, status: "digging" },
          data: {
            status: retry ? "queued" : "none_found",
            statusChangedAt: a.now,
            lastEvaluatedAt: a.now,
            digCompletedAt: a.now,
            digSkipReason: "dig_failed",
            repsChecked: Math.max(lead.repsChecked, storedCount),
            ...(retry
              ? { lastDigAt: null }
              : { expiresAt: leadExpiresAt(lead.ceoActedAt, a.now) }),
          },
        });
        if (retry) out.requeued += res.count;
        else out.noneFound += res.count;
        continue;
      }
      const res = await db.radarCeoLead.updateMany({
        where: { id: lead.id, status: "digging" },
        data: {
          status: "none_found",
          statusChangedAt: a.now,
          lastEvaluatedAt: a.now,
          digCompletedAt: a.now,
          digSkipReason: null,
          repsChecked: Math.max(lead.repsChecked, dugReps),
          expiresAt: leadExpiresAt(lead.ceoActedAt, a.now),
        },
      });
      out.noneFound += res.count;
      continue;
    }

    await db.radarCeoLead.updateMany({
      where: { id: lead.id, status: lead.status },
      data: { lastEvaluatedAt: a.now },
    });
  }
  return out;
}

// Reps covered by a dig run that produced data since `since`.
async function recentlyDugRepIds(
  competitorIds: readonly string[],
  since: Date,
): Promise<Set<string>> {
  if (competitorIds.length === 0) return new Set();
  const runs = await db.radarApifyRun.findMany({
    where: {
      purpose: { in: [...DIG_PURPOSES] },
      competitorId: { in: [...competitorIds] },
      processedAt: { gt: since },
    },
    select: { status: true, itemCount: true, repIds: true },
  });
  return new Set(runs.filter(digRunProducedData).flatMap((r) => r.repIds));
}

// ---- 3. expire ----

export async function expireCeoLeads(now: Date): Promise<number> {
  const res = await db.radarCeoLead.updateMany({
    where: {
      status: { in: ["queued", "none_found", "corroborated"] },
      OR: [
        { expiresAt: { lte: now } },
        { ceoActedAt: { lte: new Date(now.getTime() - TIER_WINDOW_MS) } },
      ],
    },
    data: { status: "expired", statusChangedAt: now },
  });
  return res.count;
}

// ---- 4. the dig phase of an activity scan ----

type LeadToDig = { id: string; competitorId: string; lastDigAt: Date | null };

function digSkipData(reason: DigSkipReason, now: Date, repsChecked: number) {
  // no_reps: nothing could ever be dug, so it is a final "none found".
  return reason === "no_reps"
    ? {
        status: "none_found",
        statusChangedAt: now,
        lastEvaluatedAt: now,
        digSkipReason: reason,
        repsChecked,
      }
    : { digSkipReason: reason, lastEvaluatedAt: now };
}

// Runs once per activity scan, when its activity and enrichment runs are
// all terminal (advanceScan "enriching"). Claims the scan's dig phase
// (digPlannedAt) atomically with the leads (queued -> digging) and the dig
// run rows. Returns false when another advancer already claimed it.
export async function planCeoLeadDigs(
  scanId: string,
  now: Date,
  o: Deadline,
): Promise<boolean> {
  const settings = await getRadarSettings();

  // (a) Stored signals first: authors enriched in this scan are resolved
  // and judged (signal quality, 4.9: only "signal" rows open or corroborate
  // a lead, so a noise CEO like never costs a dig), leads are opened or
  // refreshed, and leads with a stored rep engagement are corroborated
  // without any spend.
  await resolvePendingSignals({ now });
  await runQualityStage({ now, deadline: o, scope: { kind: "pending" } });
  await syncCeoLeads({ now, scanId });
  await retireUncountedCeoLeads(now);
  await evaluateCeoLeads({ now, settings });

  const queued: LeadToDig[] = await db.radarCeoLead.findMany({
    where: { status: "queued", ...liveLeadWhere(now) },
    orderBy: [{ firstSeenAt: "asc" }, { id: "asc" }],
    select: { id: true, competitorId: true, lastDigAt: true },
  });
  const cooldownStart = new Date(
    now.getTime() - settings.digCooldownDays * DAY_MS,
  );
  const blocked = queued.filter(
    (l) => l.lastDigAt !== null && l.lastDigAt > cooldownStart,
  );
  const toDig = queued.filter((l) => !blocked.includes(l));

  const reps = await loadNonCeoReps(
    unique(queued.map((l) => l.competitorId)),
    settings,
  );
  // (b) Cooldown: this (competitor, company) was dug recently; the stored
  // check above is all it gets.
  for (const l of blocked) {
    await db.radarCeoLead.updateMany({
      where: { id: l.id, status: "queued" },
      data: {
        status: "none_found",
        statusChangedAt: now,
        lastEvaluatedAt: now,
        digSkipReason: "cooldown",
        repsChecked: reps.get(l.competitorId)?.length ?? 0,
      },
    });
  }

  // (c) Reps already dug (for any lead of the competitor) recently: their
  // last 3 months are stored and the regular scans keep them fresh, so a
  // second dig would mostly re-buy the same items. Only the competitor's
  // other reps are dug; with none left, the stored check above is all the
  // lead gets.
  const recentlyDug = await recentlyDugRepIds(
    unique(toDig.map((l) => l.competitorId)),
    new Date(
      now.getTime() -
        Math.min(
          RADAR_CEO_LEADS.competitorDigCooldownDays,
          settings.digCooldownDays,
        ) *
          DAY_MS,
    ),
  );
  const order: string[] = [];
  const allRecentlyDug: string[] = [];
  for (const competitorId of unique(toDig.map((l) => l.competitorId))) {
    const all = reps.get(competitorId) ?? [];
    if (all.length > 0 && all.every((r) => recentlyDug.has(r.id))) {
      allRecentlyDug.push(competitorId);
    } else {
      order.push(competitorId);
    }
  }
  for (const competitorId of allRecentlyDug) {
    await db.radarCeoLead.updateMany({
      where: {
        id: {
          in: toDig
            .filter((l) => l.competitorId === competitorId)
            .map((l) => l.id),
        },
        status: "queued",
      },
      data: {
        status: "none_found",
        statusChangedAt: now,
        lastEvaluatedAt: now,
        digSkipReason: "competitor_recently_dug",
        repsChecked: reps.get(competitorId)?.length ?? 0,
      },
    });
  }
  const groups: DigCompetitor[] = order.map((competitorId) => ({
    competitorId,
    reps: (reps.get(competitorId) ?? []).filter((r) => !recentlyDug.has(r.id)),
  }));
  const monthlyLeft = Math.max(
    0,
    settings.monthlyBudgetUsd - (await monthToDateUsd(now)),
  );
  const monthlyBinds = monthlyLeft < settings.digBudgetUsd;
  const plan = planDigRuns(groups, {
    budgetUsd: Math.min(settings.digBudgetUsd, monthlyLeft),
    perProfile: settings.digMaxItemsPerProfile,
    maxDigs: settings.maxDigsPerScan,
    batchSize: settings.activityBatchSize,
  });
  const leadIdsOf = (competitorId: string) =>
    toDig.filter((l) => l.competitorId === competitorId).map((l) => l.id);

  const won = await db.$transaction(async (tx) => {
    const claim = await tx.radarScan.updateMany({
      where: { id: scanId, status: "enriching", digPlannedAt: null },
      data: {
        digPlannedAt: now,
        digsStarted: plan.digs.length,
        // Nothing dug: there is no dig author to enrich either.
        ...(plan.runs.length === 0 ? { digEnrichAt: now } : {}),
      },
    });
    if (claim.count !== 1) return false;
    for (const dig of plan.digs) {
      await tx.radarCeoLead.updateMany({
        where: { id: { in: leadIdsOf(dig.competitorId) }, status: "queued" },
        data: {
          status: "digging",
          statusChangedAt: now,
          digScanId: scanId,
          digRunIds: [],
          digStartedAt: now,
          digCompletedAt: null,
          lastDigAt: now,
          digAttempts: { increment: 1 },
          digSkipReason: null,
        },
      });
    }
    await createRunRows(tx, scanId, plan.runs);
    if (plan.digs.length > 0) {
      const rows = await tx.radarApifyRun.findMany({
        where: { scanId, purpose: { in: [...DIG_PURPOSES] } },
        select: { id: true, competitorId: true },
      });
      for (const dig of plan.digs) {
        await tx.radarCeoLead.updateMany({
          where: {
            digScanId: scanId,
            competitorId: dig.competitorId,
            status: "digging",
          },
          data: {
            digRunIds: rows
              .filter((r) => r.competitorId === dig.competitorId)
              .map((r) => r.id),
          },
        });
      }
    }
    return true;
  });
  if (!won) return false;

  for (const s of plan.skipped) {
    const reason: DigSkipReason =
      s.reason === "budget" && monthlyBinds ? "monthly_budget" : s.reason;
    await db.radarCeoLead.updateMany({
      where: { id: { in: leadIdsOf(s.competitorId) }, status: "queued" },
      data: digSkipData(reason, now, 0),
    });
  }
  if (plan.digs.length > 0) {
    console.warn(
      `[radar] scan ${scanId}: ${plan.digs.length} CEO lead digs, ${plan.runs.length} runs, ~$${plan.estimatedUsd}`,
    );
    await startPendingRuns(scanId, o);
  }
  return true;
}

// After the dig runs: enrich the dig's new authors (existing per-scan cap,
// profile-scraper batches of 10), claimed once per scan (digEnrichAt).
export async function planDigEnrichment(
  scanId: string,
  now: Date,
  o: Deadline,
): Promise<boolean> {
  const settings = await getRadarSettings();
  const enrichRuns = await db.radarApifyRun.findMany({
    where: { scanId, purpose: "enrich_authors" },
    select: { batchNo: true, personIds: true },
  });
  const used = enrichRuns.reduce((n, r) => n + r.personIds.length, 0);
  const persons = await selectPersonsToEnrich(
    scanId,
    settings.enrichMaxPersonsPerScan - used,
  );
  const firstBatchNo =
    enrichRuns.reduce((max, r) => Math.max(max, r.batchNo), 0) + 1;
  const runs =
    persons.length > 0 ? planEnrichmentRuns(persons, firstBatchNo) : [];

  const won = await db.$transaction(async (tx) => {
    const claim = await tx.radarScan.updateMany({
      where: {
        id: scanId,
        status: "enriching",
        digPlannedAt: { not: null },
        digEnrichAt: null,
      },
      data: { digEnrichAt: now },
    });
    if (claim.count !== 1) return false;
    if (persons.length > 0) {
      await tx.radarPerson.updateMany({
        where: { id: { in: persons.map((p) => p.id) } },
        data: { enrichRequestedAt: now },
      });
    }
    await createRunRows(tx, scanId, runs);
    return true;
  });
  if (won && runs.length > 0) await startPendingRuns(scanId, o);
  return won;
}

// advanceScan's hook: "continue" while a dig step was (or may have been)
// taken and the scan must be re-read; "done" once both steps are claimed.
// A failure skips the dig for this scan (the leads stay queued for the
// next one) rather than leaving the scan stuck in "enriching".
export async function advanceCeoLeadPhase(
  scanId: string,
  o: Deadline,
): Promise<"continue" | "done"> {
  const scan = await db.radarScan.findUnique({
    where: { id: scanId },
    select: { kind: true, digPlannedAt: true, digEnrichAt: true },
  });
  if (scan?.kind !== "activity") return "done";
  if (scan.digPlannedAt && scan.digEnrichAt) return "done";
  const now = new Date();
  try {
    if (!scan.digPlannedAt) await planCeoLeadDigs(scanId, now, o);
    else await planDigEnrichment(scanId, now, o);
  } catch (error) {
    console.error(
      `[radar] scan ${scanId} CEO lead dig step failed, skipping digs: ${errorMessage(error instanceof Error ? error : null)}`,
    );
    await db.radarScan.updateMany({
      where: { id: scanId, status: "enriching", digEnrichAt: null },
      data: { digPlannedAt: scan.digPlannedAt ?? now, digEnrichAt: now },
    });
  }
  return "continue";
}

// finalizeActivityScan's hook, before recomputeTiers: open leads from CEO
// signals that became ready (and were judged signal) late, retire leads
// whose trigger turned out to be noise, complete this scan's digs, re-check
// every watched lead against what is stored now, and expire old leads.
// Also run with scanId null after a quality pass changed verdicts outside a
// finalize (tick retry, re-check). Errors are logged, not thrown: the next
// scan re-runs all of it.
export async function finalizeCeoLeads(scanId: string | null, now: Date) {
  try {
    const settings = await getRadarSettings();
    await syncCeoLeads({ now, scanId });
    const retired = await retireUncountedCeoLeads(now);
    const evaluated = await evaluateCeoLeads({
      now,
      settings,
      ...(scanId ? { finalizingScanId: scanId } : {}),
    });
    // Again for leads whose dig just ended with a trigger judged noise.
    const retiredAfter = await retireUncountedCeoLeads(now);
    retired.expired += retiredAfter.expired;
    retired.repointed += retiredAfter.repointed;
    const expired = await expireCeoLeads(now);
    if (
      evaluated.corroborated +
        evaluated.noneFound +
        evaluated.lapsed +
        expired +
        retired.expired +
        retired.repointed >
      0
    ) {
      console.warn(
        `[radar] scan ${scanId ?? "(quality refresh)"} CEO leads: ${evaluated.corroborated} corroborated, ${evaluated.noneFound} none found, ${evaluated.lapsed} lapsed, ${evaluated.requeued} requeued, ${expired + retired.expired} expired, ${retired.repointed} re-pointed`,
      );
    }
  } catch (error) {
    console.error(
      `[radar] scan ${scanId} CEO lead evaluation failed: ${errorMessage(error instanceof Error ? error : null)}`,
    );
  }
}
