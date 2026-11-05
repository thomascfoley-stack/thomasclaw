import { SDR_LANE_CONFIG } from "../config";
import { emailDailyCap, linkedinDailyCap, ptDayStart } from "../caps";
import { errorText, isDryRun, ptIso, type LaneContext } from "../context";
import type { MonacoFilterRule } from "../monaco";
import { ledgerKey, type LaneDay } from "../store";
import { SDR_LANES, type SdrLaneId } from "../types";

// SDR 4 of 5: the daily report (docs/sdr-tasks.md). Counts from Monaco's
// own totals, the Linear project and the SDR's run rows, posted once a day
// as a status update on the project. No model reads anything here.

type Count = { label: string; filters: MonacoFilterRule[] };

function at(field: string, since: string): MonacoFilterRule {
  return { field, condition: "greater_than_or_equals", value: since };
}

function statusIs(status: string): MonacoFilterRule {
  return { field: "status", condition: "is", value: status };
}

export function laneHealthLine(day: LaneDay): string {
  const cfg = SDR_LANE_CONFIG[day.lane];
  const name = `${cfg.label} ${cfg.title}`;
  if (day.paused) return `${name}: PAUSED`;
  if (day.blocked > 0 || day.failed > 0) {
    return `${name}: ran with problems (${day.failed} failed, ${day.blocked} blocked, ${day.succeeded} ok)`;
  }
  if (day.succeeded > 0) return `${name}: ran (${day.succeeded})`;
  return `${name}: MISSED`;
}

// On track when every lane that is not paused ran and none failed or was
// blocked. The report lane itself is checked before its own run ends, so it
// is left out.
export function reportHealth(days: readonly LaneDay[]): "onTrack" | "atRisk" {
  const ok = days
    .filter((d) => d.lane !== "daily_report" && !d.paused)
    .every((d) => d.succeeded > 0 && d.failed === 0 && d.blocked === 0);
  return ok ? "onTrack" : "atRisk";
}

export async function runDailyReport(ctx: LaneContext): Promise<void> {
  const dayStart = ptIso(ptDayStart(ctx.now));
  const dayAgo = new Date(ctx.now.getTime() - 86_400_000).toISOString();
  const li: MonacoFilterRule = {
    field: "campaign_id",
    condition: "equals",
    value: ctx.settings.linkedinCampaignId,
  };
  const em: MonacoFilterRule = {
    field: "template_id",
    condition: "equals",
    value: ctx.settings.emailTemplateId,
  };

  const linkedin: Count[] = [
    { label: "Sequences created today", filters: [li, at("created_at", dayStart)] },
    { label: "Connection requests sent today", filters: [li, at("started_at", dayStart)] },
    { label: "Replies, last 24h", filters: [li, at("responded_at", dayAgo)] },
    { label: "Meetings booked, last 24h", filters: [li, at("meeting_booked_at", dayAgo)] },
    { label: "Queued", filters: [li, statusIs("queued")] },
    { label: "Started", filters: [li, statusIs("started")] },
    { label: "Completed", filters: [li, statusIs("completed")] },
    { label: "Paused", filters: [li, statusIs("paused")] },
    { label: "Excluded", filters: [li, statusIs("excluded")] },
  ];
  const email: Count[] = [
    { label: "Sequences created today", filters: [em, at("created_at", dayStart)] },
    { label: "Emails sent today", filters: [em, at("started_at", dayStart)] },
    { label: "Replies, last 24h", filters: [em, at("responded_at", dayAgo)] },
    { label: "Failed", filters: [em, statusIs("failed")] },
    { label: "Stopped", filters: [em, statusIs("stopped")] },
    { label: "Queued", filters: [em, statusIs("queued")] },
    { label: "Completed", filters: [em, statusIs("completed")] },
    { label: "Excluded", filters: [em, statusIs("excluded")] },
  ];

  const countAll = async (rows: Count[]) => {
    const out: string[] = [];
    for (const row of rows) {
      out.push(`${row.label}: ${await ctx.monaco.countSequences(row.filters)}`);
    }
    return out;
  };
  const liLines = await countAll(linkedin);
  const emLines = await countAll(email);
  const toContact = await ctx.linear.countToContactCards();
  const moves = await ctx.store.stageMoves(ctx.ptDate);
  const days = await ctx.store.laneDay(ptDayStart(ctx.now));
  const byLane = new Map<SdrLaneId, LaneDay>(days.map((d) => [d.lane, d]));
  const laneLines = SDR_LANES.filter((l) => l !== "daily_report").map((l) =>
    laneHealthLine(
      byLane.get(l) ?? { lane: l, paused: false, succeeded: 0, failed: 0, blocked: 0 },
    ),
  );
  const health = reportHealth(days);

  const body = [
    `**LinkedIn: Agent Native LinkedIn - Thomas** (cap ${linkedinDailyCap()} a day)`,
    ...liLines.map((l) => `- ${l}`),
    "",
    `**Email: Thomas Email Daily** (cap ${emailDailyCap(ctx.ptDate)} today)`,
    ...emLines.map((l) => `- ${l}`),
    "",
    "**Linear**",
    `- To contact cards assigned: ${toContact}`,
    `- Moved to Contacted today: ${moves.contacted}`,
    `- Moved to Interested today: ${moves.interested}`,
    "",
    "**Lanes**",
    ...laneLines.map((l) => `- ${l}`),
  ].join("\n");

  ctx.report.line(`Health: ${health === "onTrack" ? "On track" : "At risk"}`);
  for (const l of [...liLines.map((l) => `LinkedIn ${l}`), ...emLines.map((l) => `Email ${l}`)]) {
    ctx.report.line(l);
  }
  ctx.report.line(`To contact: ${toContact}, Contacted today: ${moves.contacted}, Interested today: ${moves.interested}`);
  for (const l of laneLines) ctx.report.line(l);

  if (isDryRun(ctx)) {
    ctx.report.line(`Would post "SDR daily ${ctx.ptDate}".`);
    return;
  }
  const key = ledgerKey.report(ctx.ptDate);
  const claimed = await ctx.store.claim({
    key,
    kind: "report",
    lane: ctx.lane,
    runId: ctx.runId,
    ptDate: ctx.ptDate,
    status: "pending",
    reasonCode: health,
  });
  if (!claimed) {
    ctx.report.line(`"SDR daily ${ctx.ptDate}" was already posted.`);
    return;
  }
  try {
    await ctx.linear.postProjectUpdate({
      body: `# SDR daily ${ctx.ptDate}\n\n${body}`,
      health,
    });
    await ctx.store.update(key, { status: "done" });
    ctx.report.line(`Posted "SDR daily ${ctx.ptDate}".`);
  } catch (error) {
    await ctx.store.update(key, { status: "failed" });
    ctx.report.error(
      `Project update: ${errorText(error instanceof Error ? error : null)}`,
    );
  }
}
