import { SDR_LINEAR_LABELS, SDR_SCREENING } from "../config";
import {
  errorText,
  isDryRun,
  nearDeadline,
  type LaneContext,
} from "../context";
import type { LinearCard } from "../linear";
import {
  sequenceStatusKey,
  type MonacoContact,
  type MonacoFilterRule,
  type MonacoSequence,
} from "../monaco";
import {
  classifyReply,
  TokenBudgetExceeded,
  type ReplyVerdict,
} from "../reply";
import { contactName, sdrText } from "../screening";
import { ledgerKey } from "../store";
import type { SdrStage } from "../types";

// SDR 5 of 5: reply and meeting watch (docs/sdr-tasks.md). Moves the
// company's Linear card To contact -> Contacted once the connection request
// went out and -> Interested on a booked meeting or a positive reply, notes
// other replies, and honours opt-outs (do_not_contact plus stopping the
// sequence) on both the LinkedIn campaign and the email lane.

type Channel = "linkedin" | "email";

type Watched = {
  contactId: string;
  channel: Channel;
  sequence: MonacoSequence;
  contacted: boolean;
  responded: boolean;
  booked: boolean;
};

const STOPPED = new Set(["stopped", "completed", "failed", "excluded"]);

function stageOf(card: LinearCard): string | null {
  const ids = card.labelIds;
  if (ids.includes(SDR_LINEAR_LABELS.lost)) return "lost";
  if (ids.includes(SDR_LINEAR_LABELS.opportunity)) return "opportunity";
  if (ids.includes(SDR_LINEAR_LABELS.interested)) return "interested";
  if (ids.includes(SDR_LINEAR_LABELS.contacted)) return "contacted";
  if (ids.includes(SDR_LINEAR_LABELS.toContact)) return "to_contact";
  return null;
}

// The stage a card should move to, or null when it stays. Cards only move
// forward: To contact -> Contacted, To contact or Contacted -> Interested.
export function targetStage(
  card: LinearCard,
  signal: { contacted: boolean; interested: boolean },
): SdrStage | null {
  const stage = stageOf(card);
  if (signal.interested && (stage === "to_contact" || stage === "contacted")) {
    return "interested";
  }
  if (signal.contacted && stage === "to_contact") return "contacted";
  return null;
}

async function listSince(
  ctx: LaneContext,
  scope: MonacoFilterRule,
  field: "started_at" | "responded_at" | "meeting_booked_at",
  since: string,
): Promise<MonacoSequence[]> {
  const res = await ctx.monaco.listSequences({
    filters: [scope, { field, condition: "greater_than", value: since }],
    pageSize: 100,
    sort: "-created_at",
  });
  return res.rows;
}

async function moveStage(
  ctx: LaneContext,
  card: LinearCard,
  stage: SdrStage,
  note: string,
): Promise<void> {
  if (isDryRun(ctx)) {
    ctx.report.line(`Would move ${card.identifier} to ${stage}: ${note}`);
    return;
  }
  const key = ledgerKey.stage(card.id, stage);
  const claimed = await ctx.store.claim({
    key,
    kind: "stage",
    lane: ctx.lane,
    runId: ctx.runId,
    ptDate: ctx.ptDate,
    status: "pending",
    issueId: card.id,
    stage,
  });
  if (!claimed) return;
  try {
    await ctx.linear.setStage(card.id, stage);
    await ctx.linear.addNote(card.id, note);
    await ctx.store.update(key, { status: "done" });
    ctx.report.count(`stage_${stage}`);
    ctx.report.line(`${card.identifier} ${sdrText(card.title, 60)}: ${stage}`);
  } catch (error) {
    await ctx.store.update(key, { status: "failed" });
    ctx.report.error(
      `Stage ${stage} on ${card.identifier}: ${errorText(error instanceof Error ? error : null)}`,
    );
  }
}

async function addNote(
  ctx: LaneContext,
  card: LinearCard,
  note: string,
): Promise<void> {
  if (isDryRun(ctx)) {
    ctx.report.line(`Would note ${card.identifier}: ${note}`);
    return;
  }
  try {
    await ctx.linear.addNote(card.id, note);
  } catch (error) {
    ctx.report.error(
      `Linear note on ${card.identifier}: ${errorText(error instanceof Error ? error : null)}`,
    );
  }
}

async function optOut(
  ctx: LaneContext,
  w: Watched,
  contact: MonacoContact,
  card: LinearCard | null,
): Promise<void> {
  const who = sdrText(contactName(contact), 80);
  if (isDryRun(ctx)) {
    ctx.report.line(`Would opt out ${who}`);
    return;
  }
  const key = ledgerKey.optOut(w.contactId);
  const claimed = await ctx.store.claim({
    key,
    kind: "opt_out",
    lane: ctx.lane,
    runId: ctx.runId,
    ptDate: ctx.ptDate,
    status: "pending",
    contactId: w.contactId,
    accountId: contact.account_id ?? null,
    sequenceId: w.sequence.id,
    issueId: card?.id ?? null,
  });
  if (!claimed) return;
  try {
    await ctx.monaco.setDoNotContact(w.contactId);
    if (!STOPPED.has(sequenceStatusKey(w.sequence.status))) {
      await ctx.monaco.updateSequence({
        sequenceId: w.sequence.id,
        action: "stop",
      });
    }
    if (card) await ctx.linear.addNote(card.id, `SDR opted out ${ctx.ptDate}`);
    await ctx.store.update(key, { status: "done" });
    ctx.report.count("opted_out");
    ctx.report.line(`Opted out: ${who}`);
  } catch (error) {
    // Re-claimed and finished by the next run (every step is idempotent).
    await ctx.store.update(key, { status: "failed" });
    ctx.report.error(
      `Opt-out for ${who}: ${errorText(error instanceof Error ? error : null)}`,
    );
  }
}

async function readNewestReply(
  ctx: LaneContext,
  w: Watched,
): Promise<{ key: string; verdict: ReplyVerdict } | null> {
  const messages = await ctx.monaco.getMessages({
    contactId: w.contactId,
    channels: [w.channel],
    pageSize: 10,
  });
  const since = Date.parse(w.sequence.created_at);
  const inbound = messages
    .filter(
      (m) => m.direction === "inbound" && Date.parse(m.timestamp) >= since,
    )
    .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
  const newest = inbound[0];
  if (!newest) return null;
  const key = ledgerKey.reply(w.contactId, newest.timestamp);
  if (await ctx.store.exists(key)) return null;
  const verdict = await classifyReply({
    text: newest.preview ?? "",
    model: ctx.model,
    budget: ctx.budget,
  });
  return { key, verdict };
}

export async function runReplyWatch(ctx: LaneContext): Promise<void> {
  const sinceDate = new Date(
    ctx.now.getTime() - ctx.limits.lookbackDays * 86_400_000,
  );
  const since = sinceDate.toISOString();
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

  const [started, responded, booked, emailResponded, meetings, sdrEnrolments] =
    await Promise.all([
      listSince(ctx, li, "started_at", since),
      listSince(ctx, li, "responded_at", since),
      listSince(ctx, li, "meeting_booked_at", since),
      listSince(ctx, em, "responded_at", since),
      ctx.monaco.listMeetings({
        filters: [
          { field: "created_at", condition: "greater_than", value: since },
        ],
        pageSize: 100,
        sort: "-created_at",
      }),
      ctx.store.enrolmentsSince(
        ctx.settings.linkedinCampaignId,
        new Date(ctx.now.getTime() - 120 * 86_400_000),
      ),
    ]);

  const watched = new Map<string, Watched>();
  const add = (
    seq: MonacoSequence,
    channel: Channel,
    flag: keyof Pick<Watched, "contacted" | "responded" | "booked">,
  ) => {
    if (!seq.contact_id) return;
    const key = `${channel}:${seq.contact_id}`;
    const w = watched.get(key) ?? {
      contactId: seq.contact_id,
      channel,
      sequence: seq,
      contacted: false,
      responded: false,
      booked: false,
    };
    w[flag] = true;
    watched.set(key, w);
  };
  for (const s of started) add(s, "linkedin", "contacted");
  for (const s of responded) add(s, "linkedin", "responded");
  for (const s of booked) add(s, "linkedin", "booked");
  for (const s of emailResponded) add(s, "email", "responded");

  // A new meeting at an account the SDR enrolled counts as booked.
  const meetingAccounts = new Set(
    meetings.rows.map((m) => m.account_id).filter((id): id is string => !!id),
  );
  const bookedContacts = new Set(
    sdrEnrolments
      .filter(
        (r) => r.accountId && meetingAccounts.has(r.accountId) && r.contactId,
      )
      .map((r) => r.contactId ?? ""),
  );
  for (const w of watched.values()) {
    if (w.channel === "linkedin" && bookedContacts.has(w.contactId))
      w.booked = true;
  }
  ctx.report.count("watched", watched.size);

  let processed = 0;
  for (const w of watched.values()) {
    if (processed >= SDR_SCREENING.watchMaxSequences || nearDeadline(ctx)) {
      ctx.report.count("left_for_next_run", watched.size - processed);
      break;
    }
    processed += 1;
    if (!isDryRun(ctx) && !(await ctx.stillAllowed())) {
      ctx.report.block("paused_mid_run");
      return;
    }
    try {
      await watchOne(ctx, w);
    } catch (error) {
      if (error instanceof TokenBudgetExceeded) {
        ctx.report.block("token_budget");
        return;
      }
      ctx.report.error(
        `Watch for contact ${w.contactId}: ${errorText(error instanceof Error ? error : null)}`,
      );
    }
  }
  if (ctx.report.lines.length === 0 && ctx.report.errors.length === 0) {
    ctx.report.line("No changes.");
  }
}

async function watchOne(ctx: LaneContext, w: Watched): Promise<void> {
  const contact = await ctx.monaco.getContact(w.contactId);
  const reply = w.responded ? await readNewestReply(ctx, w) : null;
  const verdict = reply?.verdict ?? null;
  if (verdict) ctx.report.count(`reply_${verdict.kind}`);
  if (reply && !isDryRun(ctx)) {
    // Claimed before acting, settled after: a reply whose actions failed is
    // read again by the next run; one another run already took is skipped.
    const claimed = await ctx.store.claim({
      key: reply.key,
      kind: "reply",
      lane: ctx.lane,
      runId: ctx.runId,
      ptDate: ctx.ptDate,
      status: "pending",
      contactId: w.contactId,
      sequenceId: w.sequence.id,
      reasonCode: reply.verdict.kind,
    });
    if (!claimed) return;
  }
  const errorsBefore = ctx.report.errors.length;
  await act(ctx, w, contact, verdict);
  if (reply && !isDryRun(ctx)) {
    await ctx.store.update(reply.key, {
      status: ctx.report.errors.length > errorsBefore ? "failed" : "done",
    });
  }
}

async function act(
  ctx: LaneContext,
  w: Watched,
  contact: MonacoContact,
  verdict: ReplyVerdict | null,
): Promise<void> {
  // Email lane replies only matter for opt-outs: there is no card to move.
  if (w.channel === "email") {
    if (verdict?.kind === "opt_out") await optOut(ctx, w, contact, null);
    return;
  }

  const company = contact.account_name ?? "";
  const found = company
    ? await ctx.linear.findCard(company)
    : { card: null, matches: 0 };
  const card = found.card;
  if (!card) {
    ctx.report.count(found.matches > 1 ? "card_ambiguous" : "card_missing");
  }

  if (verdict?.kind === "opt_out") {
    await optOut(ctx, w, contact, card);
    return;
  }
  if (!card) return;

  const interested = w.booked || verdict?.kind === "interested";
  const stage = targetStage(card, {
    contacted: w.contacted || w.responded,
    interested,
  });
  if (stage === "interested") {
    const why = w.booked
      ? "meeting booked"
      : (verdict?.summary ?? "positive reply");
    await moveStage(
      ctx,
      card,
      "interested",
      sdrText(`SDR interested ${ctx.ptDate}: ${why}`, 200),
    );
  } else if (stage === "contacted") {
    await moveStage(ctx, card, "contacted", `SDR contacted ${ctx.ptDate}`);
  }
  if (
    verdict &&
    (verdict.kind === "reply" ||
      (verdict.kind === "interested" && stage !== "interested"))
  ) {
    await addNote(
      ctx,
      card,
      sdrText(`SDR replied ${ctx.ptDate}: ${verdict.summary}`, 200),
    );
    ctx.report.line(`${card.identifier} ${sdrText(card.title, 60)}: replied`);
  }
}
