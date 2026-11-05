import { SDR_CAPS, SDR_SCREENING } from "../config";
import { ptDayStart, runAllowance } from "../caps";
import {
  errorText,
  isDryRun,
  nearDeadline,
  ptIso,
  type LaneContext,
} from "../context";
import { enrolAndRelease, reconcileEnrolments, type EnrolPick } from "../enrol";
import type { LinearCard } from "../linear";
import type { MonacoAccount, MonacoFilterRule } from "../monaco";
import {
  accountBlockReason,
  cardPassOver,
  companyMatches,
  contactName,
  hasOpenOpportunity,
  pickLinkedinContact,
  sdrText,
  type AccountSkipReason,
} from "../screening";
import { ledgerKey } from "../store";

// SDR 3 of 5: Tier 2 LinkedIn outbound (docs/sdr-tasks.md). Screens the
// operator's Direct, To contact cards in the Linear project against Monaco,
// enrols up to ctx.limits.perRun a run (perDay a day) in the lane's LinkedIn
// campaign, and writes an "SDR enrolled" or "SDR skipped" note on each
// screened card.

const CAMPAIGN_LABEL = "Agent Native LinkedIn - Thomas (Monaco)";

const SKIP_TEXT: Record<AccountSkipReason | "excluded", string> = {
  no_account: "no Monaco account",
  ambiguous_account: "more than one Monaco account matches",
  owned_by_other: "account owned by someone else",
  account_status: "account status blocks outreach",
  open_opportunity: "open opportunity",
  active_sequence: "someone at the account is in an active sequence",
  contacted_recently: "contacted in the last 90 days",
  no_target_title: "no target title",
  excluded: "excluded by Monaco",
};

type Screened =
  | { ok: true; pick: EnrolPick }
  | { ok: false; reason: AccountSkipReason; detail?: string };

// By exact name first; failing that, by name contains, keeping only accounts
// whose normalized name equals the card's ("Mutiny" and "Mutiny, Inc.").
// More than one match is ambiguous and never guessed.
async function findAccount(
  ctx: LaneContext,
  name: string,
): Promise<{ account: MonacoAccount | null; matches: number }> {
  const exact = await ctx.monaco.listAccounts({
    filters: [{ field: "name", condition: "equals", value: name.trim() }],
    pageSize: 5,
  });
  if (exact.rows.length > 0) {
    return {
      account: exact.rows.length === 1 ? (exact.rows[0] ?? null) : null,
      matches: exact.rows.length,
    };
  }
  const loose = await ctx.monaco.listAccounts({
    filters: [{ field: "name", condition: "contains", value: name.trim() }],
    pageSize: 25,
  });
  const same = loose.rows.filter((a) => companyMatches(a.name, [name]));
  return {
    account: same.length === 1 ? (same[0] ?? null) : null,
    matches: same.length,
  };
}

function accountScope(account: MonacoAccount): MonacoFilterRule {
  const domain = account.company?.domain ?? account.domains?.[0] ?? null;
  return domain
    ? { field: "account.domain", condition: "equals", value: domain }
    : { field: "account.name", condition: "equals", value: account.name ?? "" };
}

async function screenCard(
  ctx: LaneContext,
  card: LinearCard,
): Promise<Screened> {
  const { account, matches } = await findAccount(ctx, card.title);
  if (!account) {
    return {
      ok: false,
      reason: matches > 1 ? "ambiguous_account" : "no_account",
    };
  }
  const blocked = accountBlockReason(account, {
    operatorUserId: ctx.settings.operatorMonacoUserId,
    now: ctx.now,
    cooldownDays: ctx.limits.cooldownDays,
  });
  if (blocked) return { ok: false, reason: blocked };

  const opps = await ctx.monaco.listOpportunities({
    filters: [{ field: "account_id", condition: "equals", value: account.id }],
    pageSize: 25,
  });
  if (hasOpenOpportunity(opps.rows))
    return { ok: false, reason: "open_opportunity" };

  const active = await ctx.monaco.countSequences({
    operator: "and",
    filters: [
      accountScope(account),
      {
        operator: "or",
        filters: ["queued", "started", "needs_review"].map((s) => ({
          field: "status",
          condition: "is",
          value: s,
        })),
      },
    ],
  });
  if (active > 0) return { ok: false, reason: "active_sequence" };

  const since = new Date(
    ctx.now.getTime() - ctx.limits.cooldownDays * 86_400_000,
  );
  const recent = await ctx.monaco.listContacts({
    filters: [
      { field: "account_id", condition: "equals", value: account.id },
      {
        field: "last_outbound_at",
        condition: "greater_than",
        value: since.toISOString(),
      },
    ],
    pageSize: 1,
  });
  if ((recent.totalCount ?? recent.rows.length) > 0) {
    return { ok: false, reason: "contacted_recently" };
  }

  const contacts = await ctx.monaco.listContacts({
    filters: [
      { field: "account_id", condition: "equals", value: account.id },
      { field: "linkedin_url", condition: "is_not_empty" },
      { field: "do_not_contact", condition: "equals", value: false },
    ],
    pageSize: 100,
  });
  const ids = contacts.rows.map((c) => c.id);
  const [optedOut, enrolled] = await Promise.all([
    ctx.store.optedOutContactIds(ids),
    ctx.store.enrolledContactIds(ctx.settings.linkedinCampaignId, ids),
  ]);
  const contact = pickLinkedinContact(
    contacts.rows.filter((c) => !enrolled.has(c.id)),
    optedOut,
    { exact: ctx.limits.titlesPrimary, equivalent: ctx.limits.titlesSecondary },
  );
  if (!contact) return { ok: false, reason: "no_target_title" };
  return { ok: true, pick: { contact, issueId: card.id, company: card.title } };
}

async function writeNote(
  ctx: LaneContext,
  card: LinearCard,
  what: "skipped" | "enrolled",
  body: string,
): Promise<void> {
  if (isDryRun(ctx)) {
    ctx.report.line(`Would note ${card.identifier}: ${body}`);
    return;
  }
  const key = ledgerKey.note(card.id, what, ctx.ptDate);
  const claimed = await ctx.store.claim({
    key,
    kind: "note",
    lane: ctx.lane,
    runId: ctx.runId,
    ptDate: ctx.ptDate,
    status: "pending",
    issueId: card.id,
    reasonCode: what,
  });
  if (!claimed) return;
  try {
    await ctx.linear.addNote(card.id, body);
    await ctx.store.update(key, { status: "done" });
  } catch (error) {
    await ctx.store.update(key, { status: "failed" });
    ctx.report.error(
      `Linear note on ${card.identifier}: ${errorText(error instanceof Error ? error : null)}`,
    );
  }
}

export async function runLinkedinOutbound(ctx: LaneContext): Promise<void> {
  const campaignId = ctx.settings.linkedinCampaignId;
  await reconcileEnrolments(ctx, campaignId);

  const cap = ctx.limits.perDay ?? SDR_CAPS.linkedin.perDay;
  const monacoCount = await ctx.monaco.countSequences([
    { field: "campaign_id", condition: "equals", value: campaignId },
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

  const enrolledIssues = await ctx.store.enrolledIssueIds(ctx.lane);
  const picks: EnrolPick[] = [];
  const pickedCards = new Map<string, LinearCard>();
  const skips: { card: LinearCard; reason: AccountSkipReason }[] = [];
  let screened = 0;
  let after: string | null = null;

  pages: for (;;) {
    if (
      picks.length >= allowance ||
      screened >= ctx.limits.maxScreened ||
      nearDeadline(ctx)
    )
      break;
    const page = await ctx.linear.listToContactCards({
      first: SDR_CAPS.linkedin.pageSize,
      after,
    });
    for (const card of page.cards) {
      if (
        picks.length >= allowance ||
        screened >= ctx.limits.maxScreened ||
        nearDeadline(ctx)
      ) {
        break pages;
      }
      const pass = cardPassOver(card, {
        now: ctx.now,
        reservedCompanies: ctx.settings.reservedCompanies,
        enrolledIssueIds: enrolledIssues,
        skipCooldownDays: SDR_SCREENING.skipNoteCooldownDays,
      });
      if (pass) {
        ctx.report.count(`passed_${pass}`);
        continue;
      }
      screened += 1;
      const result = await screenCard(ctx, card);
      if (result.ok) {
        picks.push(result.pick);
        pickedCards.set(card.id, card);
      } else {
        skips.push({ card, reason: result.reason });
        ctx.report.count(`skipped_${result.reason}`);
      }
    }
    if (!page.hasNextPage || !page.endCursor) break;
    after = page.endCursor;
  }
  ctx.report.count("screened", screened);

  const results = await enrolAndRelease(ctx, {
    campaignId,
    audiencePrefix: "Tier2 LinkedIn",
    picks,
  });
  if (ctx.report.blockedReason) return;

  for (const { pick, outcome } of results) {
    ctx.report.count(`enrol_${outcome.status}`);
    const card = pick.issueId ? pickedCards.get(pick.issueId) : undefined;
    const who = `${sdrText(contactName(pick.contact), 80)}, ${sdrText(pick.contact.title ?? "", 80)}`;
    if (outcome.status === "skipped") continue;
    if (outcome.status === "excluded") {
      ctx.report.line(
        `Excluded by Monaco (${outcome.reason ?? "excluded"}): ${who}, ${sdrText(pick.company, 80)}`,
      );
      if (card) {
        await writeNote(
          ctx,
          card,
          "skipped",
          `SDR skipped ${ctx.ptDate}: ${SKIP_TEXT.excluded} (${outcome.reason ?? "excluded"})`,
        );
      }
      continue;
    }
    ctx.report.line(
      `Enrolled (${outcome.status}): ${who}, ${sdrText(pick.company, 80)}`,
    );
    if (
      card &&
      (outcome.status === "queued" || outcome.status === "enrolled")
    ) {
      await writeNote(
        ctx,
        card,
        "enrolled",
        sdrText(`SDR enrolled ${ctx.ptDate}: ${who}, ${CAMPAIGN_LABEL}`, 300),
      );
    }
  }

  for (const { card, reason } of skips) {
    if (!(await ctx.stillAllowed())) {
      ctx.report.block("paused_mid_run");
      return;
    }
    ctx.report.line(`Skipped ${sdrText(card.title, 80)}: ${SKIP_TEXT[reason]}`);
    await writeNote(
      ctx,
      card,
      "skipped",
      `SDR skipped ${ctx.ptDate}: ${SKIP_TEXT[reason]}`,
    );
  }
  if (results.length === 0 && skips.length === 0) {
    ctx.report.line("No candidates left to screen.");
  }
  if (isDryRun(ctx)) return;
  const added = results.filter((r) => r.outcome.status !== "skipped").length;
  ctx.report.count("today_after", countToday + added);
}
