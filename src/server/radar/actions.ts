import "server-only";

import { createHash } from "node:crypto";
import { z } from "zod";
import type { Prisma } from "~/generated/prisma/client";
import { TRPCError } from "@trpc/server";
import { recordActivityForUser } from "~/server/api/routers/trustclaw/activity-memory";
import { getComposioForUser } from "~/server/clients/composio";
import { db } from "~/server/clients/db";
import {
  RadarSlackError,
  sendRadarSlackMessage,
  type RadarSlackSender,
  type SlackDelivery,
} from "~/server/clients/radar-slack";
import {
  emailPayloadSchema,
  linkedinTouchPayloadSchema,
  notePayloadSchema,
  slackSharePayloadSchema,
  type EmailPayload,
  type LinkedinTouchPayload,
  type NotePayload,
  type SlackSharePayload,
} from "./action-payloads";
import { RADAR_PUBLISH } from "./config";
import { scheduleRadarHydraSync } from "./hydra-sync";
import { newToken } from "./runs";
import { getRadarSettings, recordSlackOutcome } from "./settings";
import {
  ACTION_KINDS,
  ACTION_STATUSES,
  RISK_CLASSES,
  type ActionKind,
  type ActionStatus,
  type RiskClass,
} from "./types";

// The action ledger (docs/radar-redesign-plan.md 6.1): draft -> approved ->
// sending -> sent | failed | unknown, with Radar's publish protocol applied
// to one row: a conditional claim, a durable sendingAt marker immediately
// before the Composio call, then confirm on success, release on a definite
// failure, and never an automatic resend after an unknown outcome.

export type ActionActor = { userId: string; email: string };

export const actionSelect = {
  id: true,
  companyId: true,
  personId: true,
  leadId: true,
  kind: true,
  riskClass: true,
  status: true,
  payload: true,
  previewHash: true,
  summary: true,
  actorUserId: true,
  actorEmail: true,
  conversationId: true,
  draftedByRunId: true,
  supersedesId: true,
  approvedAt: true,
  claimToken: true,
  claimedAt: true,
  sendingAt: true,
  sentAt: true,
  externalId: true,
  error: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.RadarActionSelect;

export type ActionRow = Prisma.RadarActionGetPayload<{
  select: typeof actionSelect;
}>;

function member<T extends string>(
  values: readonly T[],
  v: string | null | undefined,
): T | null {
  if (v === null || v === undefined) return null;
  return values.find((x) => x === v) ?? null;
}

export function previewHashOf(preview: string): string {
  return createHash("sha256").update(preview).digest("hex");
}

export function parseSlackShare(
  json: Prisma.JsonValue,
): SlackSharePayload | null {
  const r = slackSharePayloadSchema.safeParse(json);
  return r.success ? r.data : null;
}

export function parseLinkedinTouch(
  json: Prisma.JsonValue,
): LinkedinTouchPayload | null {
  const r = linkedinTouchPayloadSchema.safeParse(json);
  return r.success ? r.data : null;
}

export function parseNote(json: Prisma.JsonValue): NotePayload | null {
  const r = notePayloadSchema.safeParse(json);
  return r.success ? r.data : null;
}

export function parseEmail(json: Prisma.JsonValue): EmailPayload | null {
  const r = emailPayloadSchema.safeParse(json);
  return r.success ? r.data : null;
}

// A failure the executor classified: "not_delivered" is released for a
// later try, "unknown" freezes the row (the provider may have acted).
export class ActionExecutionError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly delivery: SlackDelivery,
  ) {
    super(message);
    this.name = "ActionExecutionError";
  }
}

// Composio's Gmail toolkit: creates a draft in the actor's own mailbox.
export const GMAIL_CREATE_DRAFT_SLUG = "GMAIL_CREATE_EMAIL_DRAFT";

const gmailDraftData = z.object({
  id: z.string().optional(),
  response_data: z.object({ id: z.string().optional() }).optional(),
});

function classifyComposioError(message: string): SlackDelivery {
  const m = message.toLowerCase();
  if (
    m.includes("not found") ||
    m.includes("does not exist") ||
    m.includes("no connected account") ||
    m.includes("not connected") ||
    m.includes("connection") ||
    m.includes("invalid") ||
    m.includes("unauthorized") ||
    m.includes("forbidden")
  ) {
    return "not_delivered";
  }
  return "unknown";
}

async function executeEmailDraft(
  row: ActionRow,
  payload: EmailPayload,
): Promise<{ externalId: string | null }> {
  if (!payload.to) {
    throw new ActionExecutionError(
      "The draft has no recipient",
      "no_recipient",
      "not_delivered",
    );
  }
  let context: Awaited<ReturnType<typeof getComposioForUser>>;
  try {
    context = await getComposioForUser(row.actorUserId);
  } catch (error) {
    const code =
      error instanceof TRPCError && error.code === "NOT_FOUND"
        ? "no_instance"
        : "composio_unavailable";
    throw new ActionExecutionError(code, code, "not_delivered");
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new ActionExecutionError("timeout", "timeout", "unknown")),
      RADAR_PUBLISH.sendTimeoutMs,
    );
  });
  let result: Awaited<ReturnType<typeof context.client.tools.execute>>;
  try {
    result = await Promise.race([
      context.client.tools.execute(GMAIL_CREATE_DRAFT_SLUG, {
        userId: context.composioUserId,
        arguments: {
          recipient_email: payload.to,
          subject: payload.subject,
          body: payload.body,
          is_html: false,
        },
        dangerouslySkipVersionCheck: true,
      }),
      timeout,
    ]);
  } catch (error) {
    if (error instanceof ActionExecutionError) throw error;
    const message = error instanceof Error ? error.message : "error";
    throw new ActionExecutionError(
      message,
      `gmail: ${message}`.slice(0, 80),
      classifyComposioError(message),
    );
  } finally {
    if (timer) clearTimeout(timer);
  }
  if (!result.successful) {
    const message = result.error ?? "gmail_failed";
    throw new ActionExecutionError(
      message,
      `gmail: ${message}`.slice(0, 80),
      classifyComposioError(message),
    );
  }
  const parsed = gmailDraftData.safeParse(result.data);
  const id = parsed.success
    ? (parsed.data.id ?? parsed.data.response_data?.id ?? null)
    : null;
  return { externalId: id };
}

// The history row the UI shows: never the raw payload, only what explains
// the entry (a touch's kind and person for the touches card).
export function toActionView(r: ActionRow) {
  const kind = member(ACTION_KINDS, r.kind);
  const status = member(ACTION_STATUSES, r.status);
  if (!kind || !status) return null;
  const touch =
    kind === "linkedin_touch" ? parseLinkedinTouch(r.payload) : null;
  const email = kind === "email_draft" ? parseEmail(r.payload) : null;
  return {
    id: r.id,
    companyId: r.companyId,
    personId: r.personId,
    kind,
    status,
    riskClass: member(RISK_CLASSES, r.riskClass) ?? "r1",
    summary: r.summary,
    actorEmail: r.actorEmail,
    conversationId: r.conversationId,
    createdAt: r.createdAt,
    approvedAt: r.approvedAt,
    sentAt: r.sentAt,
    externalId: r.externalId,
    error: r.error,
    previewHash: r.previewHash,
    touch: touch?.touch ?? null,
    // Draft bodies, so the sheet can show and edit them (Phase 3).
    draft:
      r.status === "draft" && email
        ? {
            to: email.to,
            subject: email.subject,
            body: email.body,
            rationale: email.rationale,
            text: null,
          }
        : r.status === "draft" && touch
          ? {
              to: null,
              subject: null,
              body: null,
              rationale: null,
              text: touch.text,
            }
          : null,
  };
}

export type ActionView = NonNullable<ReturnType<typeof toActionView>>;

export async function createAction(a: {
  kind: ActionKind;
  riskClass: RiskClass;
  status: Extract<ActionStatus, "draft" | "sent" | "done_manually">;
  companyId: string | null;
  personId?: string | null;
  leadId?: string | null;
  payload: Prisma.InputJsonValue;
  summary: string;
  actor: ActionActor;
  previewHash?: string | null;
  conversationId?: string | null;
  draftedByRunId?: string | null;
  supersedesId?: string | null;
}): Promise<ActionRow> {
  if (a.supersedesId) {
    await db.radarAction.updateMany({
      where: { id: a.supersedesId, status: "draft" },
      data: { status: "cancelled" },
    });
  }
  const row = await db.radarAction.create({
    data: {
      kind: a.kind,
      riskClass: a.riskClass,
      status: a.status,
      companyId: a.companyId,
      personId: a.personId ?? null,
      leadId: a.leadId ?? null,
      payload: a.payload,
      summary: a.summary.slice(0, 200),
      actorUserId: a.actor.userId,
      actorEmail: a.actor.email,
      previewHash: a.previewHash ?? null,
      conversationId: a.conversationId ?? null,
      draftedByRunId: a.draftedByRunId ?? null,
      supersedesId: a.supersedesId ?? null,
      ...(a.status === "sent" || a.status === "done_manually"
        ? { sentAt: new Date() }
        : {}),
    },
    select: actionSelect,
  });
  scheduleRadarHydraSync();
  noteActionActivity(row, a.status === "draft" ? "drafted" : "recorded");
  return row;
}

// What the user did in Radar also goes into their own memory (the team
// collection has the full row; this is the "I drafted an email to Acme"
// line in the user's history). Fire-and-forget.
function noteActionActivity(row: ActionRow, verb: string): void {
  void (async () => {
    const company = row.companyId
      ? await db.radarCompany.findUnique({
          where: { id: row.companyId },
          select: { name: true },
        })
      : null;
    recordActivityForUser(row.actorUserId, {
      kind: "radar",
      key: `radar_action_${row.id}`,
      title: `Radar: ${verb} ${row.kind.replace(/_/g, " ")}${company ? ` for ${company.name}` : ""} - ${row.summary}`,
    });
  })().catch(() => undefined);
}

export type ActionProblem = {
  ok: false;
  code: "NOT_FOUND" | "FORBIDDEN" | "CONFLICT" | "PRECONDITION_FAILED";
  message: string;
};

// The preview is the contract: approving with a hash that differs from the
// stored one means the user saw something else, so the approval is refused.
export async function approveAction(a: {
  actionId: string;
  actor: ActionActor;
  previewHash: string;
}): Promise<{ ok: true; action: ActionRow } | ActionProblem> {
  const row = await db.radarAction.findUnique({
    where: { id: a.actionId },
    select: actionSelect,
  });
  if (!row)
    return { ok: false, code: "NOT_FOUND", message: "Action not found" };
  if (row.actorUserId !== a.actor.userId) {
    return {
      ok: false,
      code: "FORBIDDEN",
      message: "Only the person who drafted this can approve it",
    };
  }
  if (row.status !== "draft") {
    return {
      ok: false,
      code: "CONFLICT",
      message: `This action is already ${row.status}`,
    };
  }
  if (row.previewHash !== a.previewHash) {
    return {
      ok: false,
      code: "PRECONDITION_FAILED",
      message: "The preview changed; review it again",
    };
  }
  const now = new Date();
  const res = await db.radarAction.updateMany({
    where: { id: row.id, status: "draft" },
    data: { status: "approved", approvedAt: now },
  });
  if (res.count === 0) {
    return { ok: false, code: "CONFLICT", message: "This action just changed" };
  }
  return { ok: true, action: { ...row, status: "approved", approvedAt: now } };
}

export async function cancelAction(a: {
  actionId: string;
  actor: ActionActor;
}): Promise<{ ok: true } | ActionProblem> {
  const res = await db.radarAction.updateMany({
    where: {
      id: a.actionId,
      actorUserId: a.actor.userId,
      status: { in: ["draft", "approved"] },
    },
    data: { status: "cancelled" },
  });
  return res.count > 0
    ? { ok: true }
    : { ok: false, code: "CONFLICT", message: "Nothing to cancel" };
}

export type ExecuteOutcome =
  | { outcome: "sent"; externalId: string | null }
  | { outcome: "released"; error: string }
  | { outcome: "unknown"; error: string }
  | {
      outcome: "skipped";
      reason: "not_approved" | "lease_lost" | "bad_payload";
    };

async function release(token: string, error: string): Promise<void> {
  await db.radarAction.updateMany({
    where: { claimToken: token, sentAt: null },
    data: {
      status: "approved",
      claimToken: null,
      claimedAt: null,
      sendingAt: null,
      error: error.slice(0, 200),
    },
  });
}

async function resolveSlackSender(
  actorUserId: string,
  payload: SlackSharePayload,
): Promise<RadarSlackSender> {
  if (payload.as === "me") {
    return { appUserId: actorUserId, channelId: payload.channelId };
  }
  const settings = await getRadarSettings();
  if (!settings.slackSenderUserId) {
    throw new RadarSlackError(
      "No Radar Slack sender is set",
      "no_sender",
      "not_delivered",
    );
  }
  return {
    appUserId: settings.slackSenderUserId,
    channelId: payload.channelId,
  };
}

async function executeSlackShare(
  row: ActionRow,
  payload: SlackSharePayload,
): Promise<{ externalId: string | null }> {
  const sender = await resolveSlackSender(row.actorUserId, payload);
  const { ts } = await sendRadarSlackMessage(sender, payload.message);
  if (payload.as === "sender") await recordSlackOutcome({ ok: true });
  return { externalId: ts };
}

// Executes one approved action exactly once. Safe to call twice: the
// second call finds no approved, unclaimed row and skips.
export async function executeRadarActionOnce(
  actionId: string,
  now = new Date(),
): Promise<ExecuteOutcome> {
  const token = newToken("act_");
  const claimed = await db.radarAction.updateMany({
    where: { id: actionId, status: "approved", claimToken: null },
    data: { status: "sending", claimToken: token, claimedAt: now },
  });
  if (claimed.count === 0)
    return { outcome: "skipped", reason: "not_approved" };

  const row = await db.radarAction.findUnique({
    where: { id: actionId },
    select: actionSelect,
  });
  const kind = row ? member(ACTION_KINDS, row.kind) : null;
  if (!row || !kind) {
    await release(token, "bad_payload");
    return { outcome: "skipped", reason: "bad_payload" };
  }

  let run: () => Promise<{ externalId: string | null }>;
  if (kind === "slack_share" || kind === "brief_share") {
    const payload = parseSlackShare(row.payload);
    if (!payload) {
      await release(token, "bad_payload");
      return { outcome: "skipped", reason: "bad_payload" };
    }
    run = () => executeSlackShare(row, payload);
  } else if (kind === "email_draft") {
    const payload = parseEmail(row.payload);
    if (!payload) {
      await release(token, "bad_payload");
      return { outcome: "skipped", reason: "bad_payload" };
    }
    run = () => executeEmailDraft(row, payload);
  } else {
    await release(token, `${kind} is not executable yet`);
    return { outcome: "skipped", reason: "bad_payload" };
  }

  // Durable marker immediately before the call; a lost lease means a
  // concurrent recovery released the row, so do not send.
  const marked = await db.radarAction.updateMany({
    where: { id: actionId, claimToken: token, sendingAt: null },
    data: { sendingAt: new Date() },
  });
  if (marked.count === 0) return { outcome: "skipped", reason: "lease_lost" };

  try {
    const { externalId } = await run();
    await db.radarAction.updateMany({
      where: { id: actionId, claimToken: token },
      data: { status: "sent", sentAt: new Date(), externalId, error: null },
    });
    scheduleRadarHydraSync();
    noteActionActivity(row, "sent");
    return { outcome: "sent", externalId };
  } catch (error) {
    const classified =
      error instanceof RadarSlackError || error instanceof ActionExecutionError
        ? error
        : null;
    const code =
      classified?.code ?? (error instanceof Error ? error.name : "error");
    if (classified?.delivery === "not_delivered") {
      await release(token, code);
      return { outcome: "released", error: code };
    }
    await db.radarAction.updateMany({
      where: { id: actionId, claimToken: token },
      data: { status: "unknown", error: `unknown: ${code}`.slice(0, 200) },
    });
    return { outcome: "unknown", error: code };
  }
}

export const RADAR_ACTION_HISTORY_LIMIT = 50;

export async function listCompanyActions(
  companyId: string,
): Promise<ActionView[]> {
  const rows = await db.radarAction.findMany({
    where: { companyId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: RADAR_ACTION_HISTORY_LIMIT,
    select: actionSelect,
  });
  return rows.flatMap((r) => {
    const v = toActionView(r);
    return v ? [v] : [];
  });
}
