import "server-only";

import moment from "moment-timezone";
import type { Prisma } from "~/generated/prisma/client";
import { db } from "~/server/clients/db";
import { listCompanyActions } from "~/server/radar/actions";
import {
  ACCOUNT_MARK_LABELS,
  ACCOUNT_MARKS,
  MARK_SOURCES,
  RADAR_TIMING,
} from "~/server/radar/config";
import { liveLeadWhere } from "~/server/radar/tiers";
import {
  icpQualified,
  reasonChips,
  triageBand,
  type TriageInput,
} from "~/server/radar/triage";
import {
  TIERS,
  type IcpBuyerLevel,
  type RadarWindow,
} from "~/server/radar/types";
import {
  feedSignalWhere,
  member,
  windowScope,
  windowStart,
  type AsOfScan,
} from "./query-helpers";
import {
  compareLeads,
  leadSummarySelect,
  toLeadSummary,
  type LeadSummary,
} from "./lead-summary";
import { toTriageSignal, triageStateOf } from "./queue-loader";
import { signalLineSelect, toSignalLine, type SignalLine } from "./signal-line";

// One account for the sheet (docs/radar-redesign-plan.md 5.6): the why, the
// people engaged, its live CEO leads with their confirming engagements, and
// the counted signals in the window grouped by day.

const accountCompanySelect = {
  id: true,
  name: true,
  linkedinUrl: true,
  universalName: true,
  tier: true,
  tierReason: true,
  previousTier: true,
  tierChangedAt: true,
  tierComputedAt: true,
  icpFit: true,
  icpFitSource: true,
  hasIcpBuyer: true,
  competitors30d: true,
  people30d: true,
  signals30d: true,
  icpBuyers30d: true,
  firstSignalAt: true,
  lastSignalAt: true,
  triageStatus: true,
  snoozedUntil: true,
  triageUpdatedAt: true,
  triageByEmail: true,
  ownerEmail: true,
  markedAs: true,
  markedAt: true,
  markedByEmail: true,
  markNote: true,
  markSource: true,
  crmRef: true,
} satisfies Prisma.RadarCompanySelect;

export type AccountPerson = {
  id: string;
  name: string | null;
  title: string | null;
  linkedinUrl: string | null;
  isIcpBuyer: boolean;
  icpLevel: IcpBuyerLevel | null;
  lastAt: Date;
  engagements: SignalLine[];
};

export type AccountDay = { day: string; label: string; signals: SignalLine[] };

export type AccountLead = LeadSummary & { engagements: SignalLine[] };

export const MAX_ACCOUNT_SIGNALS = 300;

export function groupPeople(signals: readonly SignalLine[]): AccountPerson[] {
  const byPerson = new Map<string, AccountPerson>();
  for (const s of signals) {
    if (!s.person.id || s.person.isCompanyPage) continue;
    const p = byPerson.get(s.person.id);
    if (p) {
      p.engagements.push(s);
      if (s.actedAt.getTime() > p.lastAt.getTime()) p.lastAt = s.actedAt;
    } else {
      byPerson.set(s.person.id, {
        id: s.person.id,
        name: s.person.name,
        title: s.person.title,
        linkedinUrl: s.person.linkedinUrl,
        isIcpBuyer: s.person.isIcpBuyer,
        icpLevel: s.person.icpLevel,
        lastAt: s.actedAt,
        engagements: [s],
      });
    }
  }
  return [...byPerson.values()].sort(
    (a, b) =>
      Number(b.isIcpBuyer) - Number(a.isIcpBuyer) ||
      b.engagements.length - a.engagements.length ||
      b.lastAt.getTime() - a.lastAt.getTime(),
  );
}

export function groupDays(signals: readonly SignalLine[]): AccountDay[] {
  const days = new Map<string, AccountDay>();
  for (const s of signals) {
    const m = moment(s.actedAt).tz(RADAR_TIMING.timeZone);
    const day = m.format("YYYY-MM-DD");
    const d = days.get(day) ?? { day, label: m.format("MMM D"), signals: [] };
    d.signals.push(s);
    days.set(day, d);
  }
  return [...days.values()].sort((a, b) => (a.day < b.day ? 1 : -1));
}

// The account's mark (docs/radar-marks.md), or null when unmarked.
function markOf(c: {
  markedAs: string | null;
  markedAt: Date | null;
  markedByEmail: string | null;
  markNote: string | null;
  markSource: string | null;
  crmRef: string | null;
}) {
  const mark = member(ACCOUNT_MARKS, c.markedAs);
  if (!mark) return null;
  return {
    mark,
    label: ACCOUNT_MARK_LABELS[mark].label,
    at: c.markedAt,
    byEmail: c.markedByEmail,
    note: c.markNote,
    source: member(MARK_SOURCES, c.markSource),
    crmRef: c.crmRef,
  };
}

export async function loadAccount(a: {
  asOf: AsOfScan;
  window: RadarWindow;
  companyId: string;
  now: Date;
}) {
  const company = await db.radarCompany.findFirst({
    where: { id: a.companyId, excludedAs: null },
    select: accountCompanySelect,
  });
  if (!company) return null;

  const [leadRows, timelineRows, actions] = await Promise.all([
    db.radarCeoLead.findMany({
      where: { companyId: company.id, ...liveLeadWhere(a.now) },
      select: leadSummarySelect,
    }),
    db.radarSignal.findMany({
      where: feedSignalWhere({
        ...a.asOf,
        window: a.window,
        icpOnly: false,
        companyId: company.id,
      }),
      orderBy: [{ actedAt: "desc" }, { id: "desc" }],
      take: MAX_ACCOUNT_SIGNALS + 1,
      select: signalLineSelect,
    }),
    listCompanyActions(company.id),
  ]);
  const truncated = timelineRows.length > MAX_ACCOUNT_SIGNALS;
  const timeline = timelineRows.slice(0, MAX_ACCOUNT_SIGNALS).map(toSignalLine);

  const leads = leadRows
    .flatMap((r) => {
      const l = toLeadSummary(r);
      return l ? [l] : [];
    })
    .sort(compareLeads);
  const corroboratingIds = [
    ...new Set(leads.flatMap((l) => l.corroboratingSignalIds)),
  ];
  const corroboratingRows = corroboratingIds.length
    ? await db.radarSignal.findMany({
        where: { id: { in: corroboratingIds } },
        select: signalLineSelect,
      })
    : [];
  const lineById = new Map(
    corroboratingRows.map((r) => [r.id, toSignalLine(r)] as const),
  );
  const leadDetails: AccountLead[] = leads.map((l) => ({
    ...l,
    engagements: l.corroboratingSignalIds.flatMap((id) => {
      const line = lineById.get(id);
      return line ? [line] : [];
    }),
  }));

  const scope = windowScope({ ...a.asOf, window: a.window });
  const start = scope.kind === "all" ? null : scope.start;
  const tierStart = windowStart(a.asOf.asOf, "30d");
  const triageSignals = (
    scope.kind === "all"
      ? timeline.filter(
          (s) =>
            tierStart === null || s.actedAt.getTime() > tierStart.getTime(),
        )
      : timeline
  ).map(toTriageSignal);
  const tier = member(TIERS, company.tier);
  const lead = leadDetails[0] ?? null;
  const triage = triageStateOf(company);
  const last = actions.find(
    (x) => x.status === "sent" || x.status === "done_manually",
  );
  const input: TriageInput = {
    company: {
      id: company.id,
      name: company.name,
      tier,
      tierReason: company.tierReason,
      previousTier: member(TIERS, company.previousTier),
      tierChangedAt: company.tierChangedAt,
      icpFit: company.icpFit,
      hasIcpBuyer: company.hasIcpBuyer,
      competitors30d: company.competitors30d,
      people30d: company.people30d,
      lastSignalAt: company.lastSignalAt,
    },
    lead,
    signals: triageSignals,
    latestScanId: a.asOf.scanId,
    windowStart: start,
    triage,
    lastAction: last
      ? {
          summary: last.summary,
          actorEmail: last.actorEmail,
          at: last.createdAt,
        }
      : null,
    now: a.now,
  };

  return {
    company: {
      id: company.id,
      name: company.name,
      linkedinUrl: company.linkedinUrl,
      universalName: company.universalName,
      icpFit: company.icpFit,
      icpFitSource: company.icpFitSource,
      hasIcpBuyer: company.hasIcpBuyer,
      icpQualified: icpQualified(company),
    },
    band: triageBand(input),
    reasons: reasonChips(input),
    tier: {
      tier,
      tierReason: company.tierReason,
      previousTier: member(TIERS, company.previousTier),
      tierChangedAt: company.tierChangedAt,
      tierComputedAt: company.tierComputedAt,
      signals30d: company.signals30d,
      people30d: company.people30d,
      competitors30d: company.competitors30d,
      icpBuyers30d: company.icpBuyers30d,
      firstSignalAt: company.firstSignalAt,
      lastSignalAt: company.lastSignalAt,
    },
    people: groupPeople(timeline),
    leads: leadDetails,
    days: groupDays(timeline),
    signalCount: timeline.length,
    truncated,
    triage: {
      ...triage,
      updatedAt: company.triageUpdatedAt,
      byEmail: company.triageByEmail,
    },
    mark: markOf(company),
    actions,
  };
}

export type AccountDetail = NonNullable<
  Awaited<ReturnType<typeof loadAccount>>
>;
