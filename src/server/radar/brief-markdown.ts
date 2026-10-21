import { TIER_LABELS, TRIAGE_BAND_LABELS } from "./config";
import type { Tier, TriageBand } from "./types";

// The shareable brief as Markdown (docs/radar-redesign-plan.md 6.2): the
// brief sentence and the Act-now and Worth-a-look rows with their reasons,
// ready to paste into Slack, Notion or an email.

export type BriefShareRow = {
  companyId: string;
  name: string;
  tier: Tier | null;
  band: TriageBand;
  reasons: string[];
  dashboardUrl: string;
};

export type BriefShare = {
  windowLabel: string;
  asOfLabel: string;
  sentence: string;
  counts: Record<TriageBand, number>;
  rows: BriefShareRow[];
  dashboardUrl: string;
  sharedBy: string;
};

const MAX_ROWS_PER_BAND = 15;

function rowLine(r: BriefShareRow): string {
  const tier = r.tier ? ` (${TIER_LABELS[r.tier]})` : "";
  const why = r.reasons.slice(0, 3).join(" · ");
  return `- **${r.name}**${tier}${why ? ` — ${why}` : ""} — [Radar](${r.dashboardUrl})`;
}

export function buildBriefMarkdown(b: BriefShare): string {
  const lines: string[] = [
    `# Competitor Radar brief · ${b.windowLabel}`,
    "",
    b.sentence,
    "",
    `_As of the ${b.asOfLabel} scan · ${b.counts.act} act now · ${b.counts.look} worth a look · ${b.counts.watch} to watch · shared by ${b.sharedBy}_`,
  ];
  for (const band of ["act", "look"] as const) {
    const rows = b.rows.filter((r) => r.band === band);
    if (rows.length === 0) continue;
    lines.push("", `## ${TRIAGE_BAND_LABELS[band]} (${rows.length})`, "");
    for (const r of rows.slice(0, MAX_ROWS_PER_BAND)) lines.push(rowLine(r));
    if (rows.length > MAX_ROWS_PER_BAND) {
      lines.push(
        `- +${rows.length - MAX_ROWS_PER_BAND} more in [Radar](${b.dashboardUrl})`,
      );
    }
  }
  lines.push("", `[Open Radar](${b.dashboardUrl})`);
  return lines.join("\n");
}
