import { RADAR_WINDOW_LABELS, TIER_LABELS } from "./config";
import type { ReasonChip } from "./triage";
import type { RadarWindow, Tier, TriageBand } from "./types";

// The brief strip's sentence (docs/radar-redesign-plan.md 5.3): built from
// the top "act" rows' first chip, with no model call, so it is the same for
// every reader and testable.

export type BriefRow = {
  companyName: string;
  tier: Tier | null;
  competitors30d: string[];
  leadCompetitorName: string | null;
  reasons: ReasonChip[];
};

export type BriefInput = {
  window: RadarWindow;
  counts: Record<TriageBand, number>;
  top: BriefRow[];
};

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function clauseFor(row: BriefRow): string {
  const first = row.reasons[0];
  switch (first?.key) {
    case "multi_competitor": {
      const [a, b] = row.competitors30d;
      if (a && b) return `${a} and ${b} are both working ${row.companyName}`;
      return `${row.competitors30d.length} competitors are working ${row.companyName}`;
    }
    case "ceo_confirmed":
      return row.leadCompetitorName
        ? `${row.leadCompetitorName}'s CEO and a rep are both on ${row.companyName}`
        : `a competitor's CEO and a rep are both on ${row.companyName}`;
    case "icp_buyer":
      return `an ICP buyer at ${row.companyName} drew competitor attention`;
    case "strong":
      return `${row.companyName} has a strong signal`;
    case "escalated":
      return `${row.companyName} moved up to ${row.tier ? TIER_LABELS[row.tier] : "a higher tier"}`;
    default:
      return row.tier
        ? `${row.companyName} is ${TIER_LABELS[row.tier]}`
        : `${row.companyName} needs a look`;
  }
}

function tail(counts: Record<TriageBand, number>): string {
  const parts: string[] = [];
  if (counts.look > 0) parts.push(`${counts.look} worth a look`);
  if (counts.watch > 0) parts.push(`${counts.watch} to watch`);
  if (parts.length === 0) return "Nothing else is moving.";
  return `${parts.join(", ")}.`;
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function buildBrief(i: BriefInput): string {
  const { lead } = RADAR_WINDOW_LABELS[i.window];
  if (i.counts.act > 0) {
    const clauses = i.top.slice(0, 2).map(clauseFor);
    const head =
      clauses.length > 0
        ? capitalize(clauses.join("; "))
        : `${plural(i.counts.act, "account needs", "accounts need")} action`;
    return `${head}. ${tail(i.counts)}`;
  }
  if (i.counts.look + i.counts.watch > 0) {
    return `${lead}, no account needs action. ${tail(i.counts)}`;
  }
  return `${lead}, no competitor activity on tracked accounts.`;
}
