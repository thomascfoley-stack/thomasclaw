import { SDR_TIMING } from "./config";
import {
  errorText,
  isDryRun,
  pastDeadline,
  type LaneContext,
} from "./context";
import { ptTimeLabel } from "./caps";
import { sequenceStatusKey, type MonacoContact, type MonacoSequence } from "./monaco";
import { contactName, exclusionCode, sdrText } from "./screening";
import { ledgerKey, type LedgerRow } from "./store";

// Enrolment with Radar's publish protocol: claim a ledger row per person
// before the Monaco call, make one call, read every person back, then
// release (enqueue) only the sequences the SDR itself created. An outcome
// that cannot be read back stays "unknown" and is re-read by later runs; it
// is never enrolled again.

export type EnrolPick = {
  contact: MonacoContact;
  issueId: string | null;
  company: string;
};

export type EnrolOutcome = {
  contactId: string;
  status: "queued" | "enrolled" | "excluded" | "unknown" | "failed" | "skipped";
  sequenceId: string | null;
  reason: string | null;
};

const RELEASED = new Set(["queued", "started", "completed", "responded"]);
const RELEASABLE = new Set(["needs_review", "staged"]);

async function findSequence(
  ctx: LaneContext,
  campaignId: string,
  contactId: string,
): Promise<MonacoSequence | null> {
  const res = await ctx.monaco.listSequences({
    filters: [
      { field: "campaign_id", condition: "equals", value: campaignId },
      { field: "contact_id", condition: "equals", value: contactId },
    ],
    pageSize: 5,
    sort: "-created_at",
  });
  return res.rows[0] ?? null;
}

// Settles one ledger row against what Monaco shows. Returns null when the
// sequence is not visible yet.
async function settle(
  ctx: LaneContext,
  row: Pick<LedgerRow, "key" | "contactId">,
  seq: MonacoSequence,
): Promise<EnrolOutcome> {
  const contactId = row.contactId ?? "";
  const status = sequenceStatusKey(seq.status);
  if (status === "excluded") {
    const reason = exclusionCode(seq.exclusion_info);
    await ctx.store.update(row.key, {
      status: "excluded",
      sequenceId: seq.id,
      reasonCode: reason,
    });
    return { contactId, status: "excluded", sequenceId: seq.id, reason };
  }
  if (RELEASED.has(status)) {
    await ctx.store.update(row.key, { status: "queued", sequenceId: seq.id });
    return { contactId, status: "queued", sequenceId: seq.id, reason: null };
  }
  if (RELEASABLE.has(status)) {
    const after = await ctx.monaco.updateSequence({
      sequenceId: seq.id,
      action: "enqueue",
    });
    if (sequenceStatusKey(after.status) === "queued") {
      await ctx.store.update(row.key, { status: "queued", sequenceId: seq.id });
      return { contactId, status: "queued", sequenceId: seq.id, reason: null };
    }
    await ctx.store.update(row.key, {
      status: "enrolled",
      sequenceId: seq.id,
      reasonCode: `after_enqueue_${sequenceStatusKey(after.status)}`.slice(0, 48),
    });
    ctx.report.error(
      `Enqueue did not read Queued for sequence ${seq.id} (${after.status})`,
    );
    return {
      contactId,
      status: "enrolled",
      sequenceId: seq.id,
      reason: sequenceStatusKey(after.status),
    };
  }
  // Paused, stopped or failed: leave it as Monaco has it and say so.
  await ctx.store.update(row.key, {
    status: "enrolled",
    sequenceId: seq.id,
    reasonCode: status.slice(0, 48),
  });
  return { contactId, status: "enrolled", sequenceId: seq.id, reason: status };
}

// Reads each row back, a few times while Monaco enrols asynchronously.
async function readBack(
  ctx: LaneContext,
  campaignId: string,
  rows: Pick<LedgerRow, "key" | "contactId" | "status">[],
): Promise<Map<string, EnrolOutcome>> {
  const out = new Map<string, EnrolOutcome>();
  let waiting = rows.filter((r) => r.contactId);
  for (let attempt = 0; attempt < SDR_TIMING.readbackAttempts; attempt += 1) {
    if (attempt > 0) {
      if (pastDeadline(ctx)) break;
      await ctx.sleep(SDR_TIMING.readbackDelayMs);
    }
    const still: typeof waiting = [];
    for (const row of waiting) {
      const contactId = row.contactId ?? "";
      try {
        const seq = await findSequence(ctx, campaignId, contactId);
        if (!seq) {
          still.push(row);
          continue;
        }
        out.set(contactId, await settle(ctx, row, seq));
      } catch (error) {
        ctx.report.error(
          `Read-back for contact ${contactId}: ${errorText(error instanceof Error ? error : null)}`,
        );
        await ctx.store.update(row.key, { status: "unknown" });
        out.set(contactId, {
          contactId,
          status: "unknown",
          sequenceId: null,
          reason: "readback_error",
        });
      }
    }
    waiting = still;
    if (waiting.length === 0) break;
  }
  for (const row of waiting) {
    const contactId = row.contactId ?? "";
    // Not visible yet: the outcome is unknown, never retried, re-read later.
    await ctx.store.update(row.key, { status: "unknown" });
    out.set(contactId, {
      contactId,
      status: "unknown",
      sequenceId: null,
      reason: "not_visible",
    });
  }
  return out;
}

// Earlier enrolments whose outcome is still open: read back, release what
// the SDR created, mark the rest. Runs at the start of every outbound run.
export async function reconcileEnrolments(
  ctx: LaneContext,
  campaignId: string,
): Promise<void> {
  if (isDryRun(ctx)) return;
  const since = new Date(
    ctx.now.getTime() - SDR_TIMING.reconcileLookbackDays * 86_400_000,
  );
  const open = (await ctx.store.openEnrolments(ctx.lane, since)).filter(
    (r) => r.runId !== ctx.runId && r.campaignId === campaignId,
  );
  if (open.length === 0) return;
  const outcomes = await readBack(ctx, campaignId, open);
  let released = 0;
  let neverEnrolled = 0;
  const dayAgo = ctx.now.getTime() - 86_400_000;
  for (const row of open) {
    const o = outcomes.get(row.contactId ?? "");
    if (o?.status === "queued") released += 1;
    // Monaco shows an enrolment within minutes. A day later with no sequence
    // the enrolment did not happen: release the person for a later run.
    if (o?.reason === "not_visible" && row.createdAt.getTime() < dayAgo) {
      await ctx.store.update(row.key, { status: "failed", reasonCode: "never_visible" });
      neverEnrolled += 1;
    }
  }
  ctx.report.count("reconciled", open.length);
  if (released > 0) ctx.report.count("reconciled_queued", released);
  if (neverEnrolled > 0) ctx.report.count("reconciled_never_enrolled", neverEnrolled);
}

export async function enrolAndRelease(
  ctx: LaneContext,
  a: {
    campaignId: string;
    audiencePrefix: string;
    picks: EnrolPick[];
  },
): Promise<{ pick: EnrolPick; outcome: EnrolOutcome }[]> {
  if (a.picks.length === 0) return [];
  if (isDryRun(ctx)) {
    for (const p of a.picks) {
      ctx.report.line(
        `Would enrol ${sdrText(contactName(p.contact), 80)}, ${sdrText(p.contact.title ?? "", 80)}, ${sdrText(p.company, 80)}`,
      );
    }
    ctx.report.count("would_enrol", a.picks.length);
    return a.picks.map((pick) => ({
      pick,
      outcome: {
        contactId: pick.contact.id,
        status: "skipped",
        sequenceId: null,
        reason: "dry_run",
      },
    }));
  }
  if (!(await ctx.stillAllowed())) {
    ctx.report.block("paused_mid_run");
    return [];
  }

  const claimed: EnrolPick[] = [];
  for (const p of a.picks) {
    const ok = await ctx.store.claim({
      key: ledgerKey.enrol(a.campaignId, p.contact.id),
      kind: "enrol",
      lane: ctx.lane,
      runId: ctx.runId,
      ptDate: ctx.ptDate,
      status: "pending",
      contactId: p.contact.id,
      accountId: p.contact.account_id ?? null,
      campaignId: a.campaignId,
      issueId: p.issueId,
    });
    if (ok) claimed.push(p);
    else ctx.report.count("already_claimed");
  }
  if (claimed.length === 0) return [];

  const audienceName = sdrText(
    `${a.audiencePrefix} ${ctx.ptDate} ${ptTimeLabel(ctx.now)} ${ctx.runId.slice(-6)}`,
    120,
  );
  let callFailed = false;
  try {
    await ctx.monaco.enrollContacts({
      campaignId: a.campaignId,
      audienceName,
      contactIds: claimed.map((p) => p.contact.id),
    });
  } catch (error) {
    // The call may or may not have landed: read back, never call again.
    callFailed = true;
    ctx.report.error(
      `Enrol call failed: ${errorText(error instanceof Error ? error : null)}`,
    );
  }

  const outcomes = await readBack(
    ctx,
    a.campaignId,
    claimed.map((p) => ({
      key: ledgerKey.enrol(a.campaignId, p.contact.id),
      contactId: p.contact.id,
      status: "pending",
    })),
  );
  if (callFailed) ctx.report.count("enrol_call_failed");

  return claimed.map((pick) => ({
    pick,
    outcome: outcomes.get(pick.contact.id) ?? {
      contactId: pick.contact.id,
      status: "unknown",
      sequenceId: null,
      reason: "not_visible",
    },
  }));
}
