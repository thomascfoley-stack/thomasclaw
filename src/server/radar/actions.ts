import "server-only";

import { createHash } from "node:crypto";
import type { Prisma } from "~/generated/prisma/client";
import { db } from "~/server/clients/db";
import {
  RadarSlackError,
  sendRadarSlackMessage,
  type RadarSlackSender,
} from "~/server/clients/radar-slack";
import {
  linkedinTouchPayloadSchema,
  notePayloadSchema,
  slackSharePayloadSchema,
  type LinkedinTouchPayload,
  type NotePayload,
  type SlackSharePayload,
} from "./action-payloads";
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

// The history row the UI shows: never the raw payload, only what explains
// the entry (a touch's kind and person for the touches card).
export function toActionView(r: ActionRow) {
  const kind = member(ACTION_KINDS, r.kind);
  const status = member(ACTION_STATUSES, r.status);
  if (!kind || !status) return null;
  const touch =
    kind === "linkedin_touch" ? parseLinkedinTouch(r.payload) : null;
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
    touch: touch?.touch ?? null,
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
  return db.radarAction.create({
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
    return { outcome: "sent", externalId };
  } catch (error) {
    const slack = error instanceof RadarSlackError ? error : null;
    const code = slack?.code ?? (error instanceof Error ? error.name : "error");
    if (slack?.delivery === "not_delivered") {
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
