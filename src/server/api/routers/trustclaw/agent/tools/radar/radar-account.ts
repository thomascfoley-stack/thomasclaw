import { zodSchema } from "ai";
import type { Tool } from "ai";
import { loadAccount } from "~/server/api/routers/radar/account-loader";
import { leadStatusLine } from "~/server/api/routers/radar/lead-summary";
import { formatPtLabel, getAsOf } from "~/server/api/routers/radar/query-helpers";
import type { SignalLine } from "~/server/api/routers/radar/signal-line";
import { ICP_LEVEL_LABELS, TIER_LABELS, TRIAGE_BAND_LABELS } from "~/server/radar/config";
import { getRadarSettings } from "~/server/radar/settings";
import { radarAccountSchema, type RadarAccountInput } from "./radar-account.schema";

const MAX_SIGNALS = 10;
const MAX_HISTORY = 10;

function compactSignal(s: SignalLine) {
  return {
    signalId: s.id,
    at: s.actedAt.toISOString(),
    rep: `${s.rep.name} (${s.rep.competitorName}${s.rep.roleLabel ? ` ${s.rep.roleLabel}` : ""})`,
    action: s.actionLabel,
    personId: s.person.id,
    person: s.person.name,
    personTitle: s.person.title,
    postUrl: s.postUrl,
    excerpt: s.text,
    judge: s.quality.reason
      ? `${s.quality.strength ?? "?"}/3 · ${s.quality.reason}`
      : null,
  };
}

export function createRadarAccountTool(): Tool<
  RadarAccountInput,
  Record<string, unknown>
> {
  return {
    description:
      "One Radar account in full: why it matters, the people engaged with their posts, the CEO lead, the latest competitor-rep signals, and what the team already did. Read it before drafting outreach.",
    inputSchema: zodSchema(radarAccountSchema),
    execute: async ({ companyId, window = "30d" }) => {
      const asOf = await getAsOf();
      if (asOf.asOf === null) return { error: "No completed Radar scan yet" };
      const [account, settings] = await Promise.all([
        loadAccount({ asOf, window, companyId, now: new Date() }),
        getRadarSettings(),
      ]);
      if (!account) return { error: "Not an account Radar tracks" };
      const signals = account.days.flatMap((d) => d.signals);
      return {
        asOf: formatPtLabel(asOf.asOf),
        company: {
          companyId: account.company.id,
          name: account.company.name,
          linkedinUrl: account.company.linkedinUrl,
          icpFit: account.company.icpFit,
          tier: account.tier.tier ? TIER_LABELS[account.tier.tier] : null,
          tierReason: account.tier.tierReason,
          band: TRIAGE_BAND_LABELS[account.band],
          why: account.reasons.map((c) => c.text),
          competitors30d: account.tier.competitors30d,
        },
        people: account.people.map((p) => ({
          personId: p.id,
          name: p.name,
          title: p.title,
          linkedinUrl: p.linkedinUrl,
          icpBuyer: p.isIcpBuyer
            ? (p.icpLevel ? ICP_LEVEL_LABELS[p.icpLevel] : "yes")
            : null,
          engagements: p.engagements.slice(0, 3).map(compactSignal),
        })),
        ceoLeads: account.leads.map((l) => ({
          competitor: l.competitorName,
          status: l.status,
          ceo: l.ceo.name,
          engagedWith: l.author?.name ?? null,
          line: leadStatusLine(l, settings.corroborationWindowDays),
        })),
        latestSignals: signals.slice(0, MAX_SIGNALS).map(compactSignal),
        triage: account.triage,
        history: account.actions.slice(0, MAX_HISTORY).map((a) => ({
          actionId: a.id,
          kind: a.kind,
          status: a.status,
          summary: a.summary,
          by: a.actorEmail,
          at: a.createdAt.toISOString(),
        })),
      };
    },
  };
}
