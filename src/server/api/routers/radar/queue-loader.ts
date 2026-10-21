import "server-only";

import type { Prisma } from "~/generated/prisma/client";
import { db } from "~/server/clients/db";
import { buildBrief, type BriefRow } from "~/server/radar/brief";
import { liveLeadWhere } from "~/server/radar/tiers";
import {
  compareQueueRows,
  icpQualified,
  newThisScan as countNewThisScan,
  reasonChips,
  triageBand,
  type ReasonChip,
  type TriageInput,
  type TriageSignal,
} from "~/server/radar/triage";
import {
  COUNTED_SIGNAL_WHERE,
  TIERS,
  type RadarWindow,
  type Tier,
  type TriageBand,
} from "~/server/radar/types";
import {
  accountWhere,
  ceoLeadWhere,
  feedSignalWhere,
  member,
  windowScope,
  type AsOfScan,
  type WindowScope,
} from "./query-helpers";
import {
  compareLeads,
  leadSummarySelect,
  toLeadSummary,
  type LeadSummary,
} from "./lead-summary";
import { signalLineSelect, toSignalLine, type SignalLine } from "./signal-line";

// The ranked queue (docs/radar-redesign-plan.md 4, 5.5): every account with
// counted activity or a live CEO lead inside the window, with its band, its
// reason chips, its newest signal and its lead. Loaded in four queries and
// assembled in memory; the band is not a column, so paging is by slice.

export const queueCompanySelect = {
  id: true,
  name: true,
  linkedinUrl: true,
  tier: true,
  tierReason: true,
  previousTier: true,
  tierChangedAt: true,
  icpFit: true,
  hasIcpBuyer: true,
  competitors30d: true,
  people30d: true,
  signals30d: true,
  lastSignalAt: true,
} satisfies Prisma.RadarCompanySelect;

export type QueueCompanyRow = Prisma.RadarCompanyGetPayload<{
  select: typeof queueCompanySelect;
}>;

export type QueueRow = {
  company: {
    id: string;
    name: string;
    linkedinUrl: string | null;
    tier: Tier | null;
    tierReason: string | null;
    previousTier: Tier | null;
    tierChangedAt: Date | null;
    icpFit: number | null;
    hasIcpBuyer: boolean;
    icpQualified: boolean;
  };
  band: TriageBand;
  reasons: ReasonChip[];
  counts: {
    newInWindow: number;
    newThisScan: number;
    signals30d: number;
    people30d: number;
    competitors30d: string[];
  };
  lastSignalAt: Date | null;
  latest: SignalLine | null;
  lead: LeadSummary | null;
  competitorSlugs: string[];
};

export const MAX_QUEUE_COMPANIES = 1000;
export const MAX_QUEUE_SIGNALS = 3000;

export function toTriageSignal(s: SignalLine): TriageSignal {
  return {
    actedAt: s.actedAt,
    firstSeenScanId: s.scanId,
    kind: s.kind,
    qualityStrength: s.quality.strength,
    qualityReason: s.quality.reason,
    competitorName: s.rep.competitorName,
    repName: s.rep.name,
    authorName: s.person.name,
    authorTitle: s.person.title,
    authorIsIcpBuyer: s.person.isIcpBuyer,
  };
}

export function toBriefRow(r: QueueRow): BriefRow {
  return {
    companyName: r.company.name,
    tier: r.company.tier,
    competitors30d: r.counts.competitors30d,
    leadCompetitorName: r.lead?.competitorName ?? null,
    reasons: r.reasons,
  };
}

export function countBands(
  rows: readonly QueueRow[],
): Record<TriageBand, number> {
  const counts: Record<TriageBand, number> = { act: 0, look: 0, watch: 0 };
  for (const r of rows) counts[r.band] += 1;
  return counts;
}

// Pure: companies, their live leads and their window signals -> sorted rows.
export function assembleQueue(a: {
  companies: readonly QueueCompanyRow[];
  leads: readonly LeadSummary[];
  signals: readonly SignalLine[];
  latestScanId: string;
  scope: WindowScope;
}): QueueRow[] {
  const leadsByCompany = new Map<string, LeadSummary[]>();
  for (const l of a.leads) {
    const list = leadsByCompany.get(l.companyId) ?? [];
    list.push(l);
    leadsByCompany.set(l.companyId, list);
  }
  const signalsByCompany = new Map<string, SignalLine[]>();
  for (const s of a.signals) {
    if (!s.companyId) continue;
    const list = signalsByCompany.get(s.companyId) ?? [];
    list.push(s);
    signalsByCompany.set(s.companyId, list);
  }
  const windowStart =
    a.scope.kind === "since" || a.scope.kind === "scan" ? a.scope.start : null;

  const rows: QueueRow[] = a.companies.map((c) => {
    const signals = signalsByCompany.get(c.id) ?? [];
    const lead = (leadsByCompany.get(c.id) ?? []).sort(compareLeads)[0] ?? null;
    const tier = member(TIERS, c.tier);
    const input: TriageInput = {
      company: {
        id: c.id,
        name: c.name,
        tier,
        tierReason: c.tierReason,
        previousTier: member(TIERS, c.previousTier),
        tierChangedAt: c.tierChangedAt,
        icpFit: c.icpFit,
        hasIcpBuyer: c.hasIcpBuyer,
        competitors30d: c.competitors30d,
        people30d: c.people30d,
        lastSignalAt: c.lastSignalAt,
      },
      lead,
      signals: signals.map(toTriageSignal),
      latestScanId: a.latestScanId,
      windowStart,
    };
    const fresh = countNewThisScan(input.signals, a.latestScanId);
    const slugs = new Set<string>(signals.map((s) => s.rep.competitorSlug));
    if (lead) slugs.add(lead.competitorSlug);
    return {
      company: {
        id: c.id,
        name: c.name,
        linkedinUrl: c.linkedinUrl,
        tier,
        tierReason: c.tierReason,
        previousTier: member(TIERS, c.previousTier),
        tierChangedAt: c.tierChangedAt,
        icpFit: c.icpFit,
        hasIcpBuyer: c.hasIcpBuyer,
        icpQualified: icpQualified(c),
      },
      band: triageBand(input),
      reasons: reasonChips(input),
      counts: {
        newInWindow: a.scope.kind === "all" ? fresh : signals.length,
        newThisScan: fresh,
        signals30d: c.signals30d,
        people30d: c.people30d,
        competitors30d: c.competitors30d,
      },
      lastSignalAt: c.lastSignalAt,
      latest: signals[0] ?? null,
      lead,
      competitorSlugs: [...slugs],
    };
  });

  rows.sort((x, y) =>
    compareQueueRows(
      {
        band: x.band,
        newInWindow: x.counts.newInWindow,
        people30d: x.counts.people30d,
        icpQualified: x.company.icpQualified,
        lastSignalAt: x.lastSignalAt,
        name: x.company.name,
      },
      {
        band: y.band,
        newInWindow: y.counts.newInWindow,
        people30d: y.counts.people30d,
        icpQualified: y.company.icpQualified,
        lastSignalAt: y.lastSignalAt,
        name: y.company.name,
      },
    ),
  );
  return rows;
}

export async function loadQueue(a: {
  asOf: AsOfScan;
  window: RadarWindow;
  icpOnly: boolean;
  now: Date;
}): Promise<{
  rows: QueueRow[];
  counts: Record<TriageBand, number>;
  newThisScan: number;
  brief: string;
}> {
  const scope = windowScope({ ...a.asOf, window: a.window });
  const [companies, leadRows, newThisScan] = await Promise.all([
    db.radarCompany.findMany({
      where: accountWhere({ ...a.asOf, window: a.window, icpOnly: a.icpOnly }),
      select: queueCompanySelect,
      orderBy: [
        { lastSignalAt: { sort: "desc", nulls: "last" } },
        { id: "asc" },
      ],
      take: MAX_QUEUE_COMPANIES,
    }),
    db.radarCeoLead.findMany({
      where: {
        ...liveLeadWhere(a.now),
        ...ceoLeadWhere({
          ...a.asOf,
          window: a.window,
          icpOnly: a.icpOnly,
          includeExpired: false,
        }),
      },
      select: leadSummarySelect,
    }),
    db.radarSignal.count({
      where: {
        firstSeenScanId: a.asOf.scanId,
        ...COUNTED_SIGNAL_WHERE,
        company: { is: { excludedAs: null } },
      },
    }),
  ]);
  const leads = leadRows.flatMap((r) => {
    const l = toLeadSummary(r);
    return l ? [l] : [];
  });

  // Accounts Super through a lead alone have no counted signal in the
  // window; the lead still lists them.
  const known = new Set(companies.map((c) => c.id));
  const missing = [...new Set(leads.map((l) => l.companyId))].filter(
    (id) => !known.has(id),
  );
  const extra = missing.length
    ? await db.radarCompany.findMany({
        where: { id: { in: missing }, excludedAs: null },
        select: queueCompanySelect,
      })
    : [];
  const all = [...companies, ...extra];
  const ids = all.map((c) => c.id);

  const signalRows = ids.length
    ? await db.radarSignal.findMany({
        where: {
          companyId: { in: ids },
          ...feedSignalWhere({
            ...a.asOf,
            // "all" would load every row ever; the tier window is enough to
            // explain a row, and "new" is counted per scan.
            window: a.window === "all" ? "30d" : a.window,
            icpOnly: false,
          }),
        },
        orderBy: [{ actedAt: "desc" }, { id: "desc" }],
        take: MAX_QUEUE_SIGNALS,
        select: signalLineSelect,
      })
    : [];

  const rows = assembleQueue({
    companies: all,
    leads,
    signals: signalRows.map(toSignalLine),
    latestScanId: a.asOf.scanId,
    scope,
  });
  const counts = countBands(rows);
  const brief = buildBrief({
    window: a.window,
    counts,
    top: rows
      .filter((r) => r.band === "act")
      .slice(0, 2)
      .map(toBriefRow),
  });
  return { rows, counts, newThisScan, brief };
}
