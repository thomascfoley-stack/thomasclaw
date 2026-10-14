import "server-only";

import type { Prisma } from "~/generated/prisma/client";
import { db } from "~/server/clients/db";
import {
  alertedTierAfterRecompute,
  computeCompanyTier,
  tierWindowStart,
  type CompanyTierResult,
  type TierCeoLead,
  type TierSignal,
} from "./tiers";
import { COUNTED_SIGNAL_WHERE, TIERS, type Tier } from "./types";

// Tier materialisation (docs/competitor-radar.md 4.6). Runs once per
// activity scan, in finalize, as of asOf = the scan's tiersAsOf. Only rows
// whose values change are written.

const WRITE_BATCH = 100;

function parseTier(value: string | null): Tier | null {
  return TIERS.find((t) => t === value) ?? null;
}

function sameDate(a: Date | null, b: Date | null): boolean {
  return (a?.getTime() ?? null) === (b?.getTime() ?? null);
}

function laterDate(a: Date | null, b: Date | null): Date | null {
  if (!a) return b;
  if (!b) return a;
  return a.getTime() >= b.getTime() ? a : b;
}

function earlierDate(a: Date | null, b: Date | null): Date | null {
  if (!a) return b;
  if (!b) return a;
  return a.getTime() <= b.getTime() ? a : b;
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

export async function recomputeTiers(
  asOf: Date,
): Promise<{ companiesUpdated: number; tierChanges: number; cooled: number }> {
  // Only rows that count: ready AND judged "signal" (4.9). Noise and
  // not-yet-judged rows never make a tier.
  const readyUpTo = {
    ...COUNTED_SIGNAL_WHERE,
    firstSeenAt: { lte: asOf },
  } as const;

  // 1. Ready signals inside (asOf - 30 d, asOf], with competitor names and
  //    the author's ICP-buyer flag.
  const recent = await db.radarSignal.findMany({
    where: {
      ...readyUpTo,
      companyId: { not: null },
      actedAt: { gt: tierWindowStart(asOf), lte: asOf },
    },
    select: {
      companyId: true,
      competitorId: true,
      authorPersonId: true,
      actedAt: true,
    },
  });
  // Corroborated CEO leads whose CEO engagement is inside the window (4.8).
  const [competitors, buyers, allLeads] = await Promise.all([
    db.radarCompetitor.findMany({ select: { id: true, name: true } }),
    db.radarPerson.findMany({
      where: { isIcpBuyer: true },
      select: { id: true },
    }),
    db.radarCeoLead.findMany({
      where: {
        status: "corroborated",
        ceoActedAt: { gt: tierWindowStart(asOf), lte: asOf },
      },
      select: {
        companyId: true,
        competitorId: true,
        ceoActedAt: true,
        tierReason: true,
        corroboratingSignalIds: true,
        triggeringSignalId: true,
      },
    }),
  ]);
  // Defense in depth (4.9): a lead counts only while its triggering CEO
  // engagement counts (ready + signal). Lead maintenance retires the others,
  // but a dig can finish between a verdict and that cleanup. A lead whose
  // trigger row is gone (legacy, SetNull) is left as it is.
  const triggerIds = [
    ...new Set(
      allLeads.flatMap((l) =>
        l.triggeringSignalId ? [l.triggeringSignalId] : [],
      ),
    ),
  ];
  const countedTriggers = new Set(
    triggerIds.length === 0
      ? []
      : (
          await db.radarSignal.findMany({
            where: { id: { in: triggerIds }, ...COUNTED_SIGNAL_WHERE },
            select: { id: true },
          })
        ).map((t) => t.id),
  );
  const leads = allLeads.filter(
    (l) =>
      l.triggeringSignalId === null ||
      countedTriggers.has(l.triggeringSignalId),
  );
  const competitorName = new Map(competitors.map((c) => [c.id, c.name]));
  const buyerIds = new Set(buyers.map((b) => b.id));

  const byCompany = new Map<string, TierSignal[]>();
  for (const s of recent) {
    if (!s.companyId) continue;
    const list = byCompany.get(s.companyId) ?? [];
    list.push({
      companyId: s.companyId,
      competitorId: s.competitorId,
      competitorName: competitorName.get(s.competitorId) ?? "Unknown",
      authorPersonId: s.authorPersonId,
      authorIsIcpBuyer: s.authorPersonId
        ? buyerIds.has(s.authorPersonId)
        : false,
      actedAt: s.actedAt,
    });
    byCompany.set(s.companyId, list);
  }
  // A corroborated lead's engagements may fall outside the ready signals
  // loaded above (an older CEO engagement, a rep engagement older than the
  // tier window). The lead's engagements count as activity
  // for first/lastSignalAt, which the dashboard's window filter and sort
  // use, so the Super account Slack escalates is listed too.
  const corroborating = new Map(
    (
      await db.radarSignal.findMany({
        where: {
          id: {
            in: [...new Set(leads.flatMap((l) => l.corroboratingSignalIds))],
          },
          firstSeenAt: { lte: asOf },
          actedAt: { lte: asOf },
        },
        select: { id: true, actedAt: true },
      })
    ).map((s) => [s.id, s.actedAt]),
  );
  const leadSpan = new Map<string, { first: Date | null; last: Date | null }>();
  for (const l of leads) {
    const dates = [
      l.ceoActedAt,
      ...l.corroboratingSignalIds.flatMap((id) => {
        const at = corroborating.get(id);
        return at ? [at] : [];
      }),
    ];
    const cur = leadSpan.get(l.companyId) ?? { first: null, last: null };
    for (const d of dates) {
      cur.first = earlierDate(cur.first, d);
      cur.last = laterDate(cur.last, d);
    }
    leadSpan.set(l.companyId, cur);
  }

  const leadsByCompany = new Map<string, TierCeoLead[]>();
  for (const l of leads) {
    const name = competitorName.get(l.competitorId) ?? "Unknown";
    const list = leadsByCompany.get(l.companyId) ?? [];
    list.push({
      competitorName: name,
      ceoActedAt: l.ceoActedAt,
      reason: l.tierReason ?? `${name} CEO + a ${name} rep engaged here`,
    });
    leadsByCompany.set(l.companyId, list);
  }

  // 2. All-time aggregates over ready signals seen by asOf.
  const [spans, authorPairs, repLast] = await Promise.all([
    db.radarSignal.groupBy({
      by: ["companyId"],
      where: { ...readyUpTo, companyId: { not: null } },
      _max: { actedAt: true },
      _min: { actedAt: true },
    }),
    db.radarSignal.groupBy({
      by: ["companyId", "authorPersonId"],
      where: {
        ...readyUpTo,
        companyId: { not: null },
        authorPersonId: { not: null },
      },
    }),
    db.radarSignal.groupBy({
      by: ["repId"],
      where: readyUpTo,
      _max: { actedAt: true },
    }),
  ]);
  const span = new Map<string, { first: Date | null; last: Date | null }>();
  for (const g of spans) {
    if (g.companyId) {
      span.set(g.companyId, { first: g._min.actedAt, last: g._max.actedAt });
    }
  }
  const hasBuyer = new Set<string>();
  for (const g of authorPairs) {
    if (g.companyId && g.authorPersonId && buyerIds.has(g.authorPersonId)) {
      hasBuyer.add(g.companyId);
    }
  }

  // 3. Universe: every company with a ready signal ever, every company with
  //    a live corroborated CEO lead, plus every company that still carries a
  //    tier (it cools).
  const companies = await db.radarCompany.findMany({
    where: {
      OR: [
        { id: { in: [...span.keys(), ...leadsByCompany.keys()] } },
        { tier: { not: null } },
      ],
    },
    select: {
      id: true,
      tier: true,
      tierReason: true,
      signals30d: true,
      people30d: true,
      competitors30d: true,
      icpBuyers30d: true,
      hasIcpBuyer: true,
      firstSignalAt: true,
      lastSignalAt: true,
      alertedTier: true,
      alertedAt: true,
    },
  });

  let tierChanges = 0;
  let cooled = 0;
  const writes: Array<{ id: string; data: Prisma.RadarCompanyUpdateInput }> =
    [];
  // alertedTier is owned by publishEscalations: never written blindly here
  // (a concurrent confirm between our read and write would be undone and the
  // escalation re-sent). Resets are conditional on the value we read and on
  // no open claim.
  const alertResets: Array<{
    id: string;
    from: string | null;
    to: Tier | null;
  }> = [];
  for (const c of companies) {
    const result: CompanyTierResult = computeCompanyTier(
      byCompany.get(c.id) ?? [],
      asOf,
      leadsByCompany.get(c.id) ?? [],
    );
    const ready = span.get(c.id) ?? {
      first: c.firstSignalAt,
      last: c.lastSignalAt,
    };
    const fromLead = leadSpan.get(c.id);
    const s = fromLead
      ? {
          first: earlierDate(ready.first, fromLead.first),
          last: laterDate(ready.last, fromLead.last),
        }
      : ready;
    const buyer = hasBuyer.has(c.id);
    const oldTier = parseTier(c.tier);
    const alertedTier = alertedTierAfterRecompute({
      tier: result.tier,
      alertedTier: parseTier(c.alertedTier),
      alertedAt: c.alertedAt,
      asOf,
    });
    const tierChanged = oldTier !== result.tier;
    const changed =
      tierChanged ||
      c.tierReason !== result.tierReason ||
      c.signals30d !== result.signals30d ||
      c.people30d !== result.people30d ||
      !sameList(c.competitors30d, result.competitors30d) ||
      c.icpBuyers30d !== result.icpBuyers30d ||
      c.hasIcpBuyer !== buyer ||
      !sameDate(c.firstSignalAt, s.first) ||
      !sameDate(c.lastSignalAt, s.last);
    if (parseTier(c.alertedTier) !== alertedTier) {
      alertResets.push({ id: c.id, from: c.alertedTier, to: alertedTier });
    }
    if (!changed) continue;
    if (tierChanged) {
      tierChanges += 1;
      if (result.tier === "cooled") cooled += 1;
    }
    writes.push({
      id: c.id,
      data: {
        tier: result.tier,
        tierReason: result.tierReason,
        signals30d: result.signals30d,
        people30d: result.people30d,
        competitors30d: result.competitors30d,
        icpBuyers30d: result.icpBuyers30d,
        hasIcpBuyer: buyer,
        firstSignalAt: s.first,
        lastSignalAt: s.last,
        tierComputedAt: asOf,
        ...(tierChanged ? { previousTier: oldTier, tierChangedAt: asOf } : {}),
      },
    });
  }
  for (let i = 0; i < writes.length; i += WRITE_BATCH) {
    const batch = writes.slice(i, i + WRITE_BATCH);
    await db.$transaction(
      batch.map((w) =>
        db.radarCompany.update({ where: { id: w.id }, data: w.data }),
      ),
    );
  }

  for (const r of alertResets) {
    await db.radarCompany.updateMany({
      where: { id: r.id, alertedTier: r.from, alertClaimToken: null },
      data: { alertedTier: r.to },
    });
  }

  // 4. The Cooled sweep: a cooled company never keeps an alert.
  await db.radarCompany.updateMany({
    where: { tier: "cooled", alertedTier: { not: null } },
    data: { alertedTier: null },
  });

  // 5. Rep freshness (newest ready signal per rep).
  const repLastAt = new Map<string, Date | null>();
  for (const g of repLast) repLastAt.set(g.repId, g._max.actedAt);
  if (repLastAt.size > 0) {
    const reps = await db.radarRep.findMany({
      where: { id: { in: [...repLastAt.keys()] } },
      select: { id: true, lastSignalAt: true },
    });
    const repWrites = reps.filter(
      (r) => !sameDate(r.lastSignalAt, repLastAt.get(r.id) ?? null),
    );
    for (let i = 0; i < repWrites.length; i += WRITE_BATCH) {
      await db.$transaction(
        repWrites.slice(i, i + WRITE_BATCH).map((r) =>
          db.radarRep.update({
            where: { id: r.id },
            data: { lastSignalAt: repLastAt.get(r.id) ?? null },
          }),
        ),
      );
    }
  }

  return { companiesUpdated: writes.length, tierChanges, cooled };
}

// Section 3.7 step 4: ready, non-baseline, unclaimed signals judged
// "signal" (4.9) become publishable as of this finalize's asOf.
export async function stampPublishable(asOf: Date): Promise<number> {
  const res = await db.radarSignal.updateMany({
    where: {
      ...COUNTED_SIGNAL_WHERE,
      isBaseline: false,
      publishableAt: null,
      publishClaimToken: null,
      publishedAt: null,
      readyAt: { lte: asOf },
    },
    data: { publishableAt: asOf },
  });
  return res.count;
}
