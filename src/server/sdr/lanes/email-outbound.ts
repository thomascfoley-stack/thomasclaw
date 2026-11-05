import { SDR_EMAIL_ACCOUNT_STATUSES, SDR_SCREENING } from "../config";
import { emailDailyCap, ptDayStart, runAllowance } from "../caps";
import { nearDeadline, ptIso, type LaneContext } from "../context";
import { enrolAndRelease, reconcileEnrolments, type EnrolPick } from "../enrol";
import type { MonacoContact, MonacoFilterExpr } from "../monaco";
import { contactName, emailScreen, sdrText } from "../screening";

// SDR 1 of 5: daily email outbound (docs/sdr-tasks.md). Picks up to
// ctx.limits.perRun people a run from Monaco, never past the day's cap (the
// ramp, or the lane's flat cap), and enrols them in the lane's email
// campaign. Monaco sends; this lane never does.

export function emailCandidateFilters(
  titles: readonly string[],
  operatorUserId: string,
): MonacoFilterExpr {
  return {
    operator: "and",
    filters: [
      { field: "email", condition: "is_not_empty" },
      { field: "last_outbound_at", condition: "is_empty" },
      { field: "last_inbound_at", condition: "is_empty" },
      { field: "do_not_contact", condition: "equals", value: false },
      {
        operator: "or",
        filters: SDR_EMAIL_ACCOUNT_STATUSES.map((s) => ({
          field: "account.status",
          condition: "is",
          value: s,
        })),
      },
      {
        operator: "or",
        filters: [
          { field: "account.owner", condition: "is", value: "Not Assigned" },
          { field: "account.owner", condition: "is", value: operatorUserId },
        ],
      },
      {
        operator: "or",
        filters: titles.map((t) => ({
          field: "title",
          condition: "contains",
          value: t,
        })),
      },
    ],
  };
}

async function accountContactedRecently(
  ctx: LaneContext,
  accountId: string,
): Promise<boolean> {
  const since = new Date(
    ctx.now.getTime() - ctx.limits.cooldownDays * 86_400_000,
  );
  const res = await ctx.monaco.listContacts({
    filters: [
      { field: "account_id", condition: "equals", value: accountId },
      {
        field: "last_outbound_at",
        condition: "greater_than",
        value: since.toISOString(),
      },
    ],
    pageSize: 1,
  });
  return (res.totalCount ?? res.rows.length) > 0;
}

export async function runEmailOutbound(ctx: LaneContext): Promise<void> {
  const { emailCampaignId, emailTemplateId, operatorMonacoUserId } =
    ctx.settings;
  await reconcileEnrolments(ctx, emailCampaignId);

  const cap =
    ctx.limits.perDay ?? emailDailyCap(ctx.ptDate, ctx.settings.emailRamp);
  const monacoCount = await ctx.monaco.countSequences([
    { field: "template_id", condition: "equals", value: emailTemplateId },
    {
      field: "created_at",
      condition: "greater_than_or_equals",
      value: ptIso(ptDayStart(ctx.now)),
    },
  ]);
  const ledgerCount = await ctx.store.countEnrolments(ctx.lane, ctx.ptDate);
  const countToday = Math.max(monacoCount, ledgerCount);
  ctx.report.count("cap", cap);
  ctx.report.count("today_before", countToday);
  const allowance = runAllowance({
    perRun: ctx.limits.perRun,
    cap,
    countToday,
    limitOverride: ctx.limitOverride,
  });
  if (allowance === 0) {
    ctx.report.line(`Cap reached: ${countToday} of ${cap} today.`);
    return;
  }

  const picks: EnrolPick[] = [];
  const pickedAccounts = new Set<string>();
  const seen = new Set<string>();
  const competitors = ctx.settings.competitorCompanies;
  outer: for (const titles of [
    ctx.limits.titlesPrimary,
    ctx.limits.titlesSecondary,
  ]) {
    for (let page = 1; page <= SDR_SCREENING.emailMaxPagesPerPass; page += 1) {
      if (picks.length >= allowance || nearDeadline(ctx)) break outer;
      const res = await ctx.monaco.listContacts({
        filters: emailCandidateFilters(titles, operatorMonacoUserId),
        page,
        pageSize: SDR_SCREENING.emailPageSize,
        sort: "-created_at",
      });
      const fresh = res.rows.filter((c) => !seen.has(c.id));
      for (const c of fresh) seen.add(c.id);
      const ids = fresh.map((c) => c.id);
      const [optedOut, enrolled] = await Promise.all([
        ctx.store.optedOutContactIds(ids),
        ctx.store.enrolledContactIds(emailCampaignId, ids),
      ]);
      for (const c of fresh) {
        if (picks.length >= allowance || nearDeadline(ctx)) break outer;
        const reason = emailScreen(c, {
          pickedAccounts,
          optedOut,
          enrolled,
          competitors,
        });
        if (reason) {
          ctx.report.count(`passed_${reason}`);
          continue;
        }
        if (
          c.account_id &&
          (await accountContactedRecently(ctx, c.account_id))
        ) {
          ctx.report.count("passed_account_contacted_30d");
          continue;
        }
        picks.push({
          contact: c,
          issueId: null,
          company: c.account_name ?? "",
        });
        if (c.account_id) pickedAccounts.add(c.account_id);
      }
      if (res.rows.length < SDR_SCREENING.emailPageSize) break;
    }
  }

  if (picks.length === 0) {
    ctx.report.line("No eligible candidates this run.");
    return;
  }

  const results = await enrolAndRelease(ctx, {
    campaignId: emailCampaignId,
    audiencePrefix: "Email Daily",
    picks,
  });
  for (const { pick, outcome } of results) {
    ctx.report.count(`enrol_${outcome.status}`);
    if (outcome.status === "skipped") continue;
    ctx.report.line(describe(pick.contact, outcome.status, outcome.reason));
  }
  const added = results.filter((r) => r.outcome.status !== "skipped").length;
  ctx.report.count("today_after", countToday + added);
}

function describe(
  c: MonacoContact,
  status: string,
  reason: string | null,
): string {
  const who = `${sdrText(contactName(c), 80)}, ${sdrText(c.title ?? "", 80)}, ${sdrText(c.account_name ?? "", 80)}`;
  if (status === "queued") return `Enrolled and queued: ${who}`;
  if (status === "excluded")
    return `Excluded by Monaco (${reason ?? "excluded"}): ${who}`;
  return `Enrolled, ${status}${reason ? ` (${reason})` : ""}: ${who}`;
}
