import "server-only";
import { TRPCError } from "@trpc/server";
import { db } from "~/server/clients/db";
import { env } from "~/env";
import {
  digitsOnly,
  isWhatsAppConfigured,
  maskWhatsAppNumber,
} from "~/server/clients/whatsapp";
import { formatLinkCode, generateLinkCode, hashLinkCode } from "./link-code";
import type { WhatsAppLinkState } from "./whatsapp-link.schema";

export const WHATSAPP_KIND = "whatsapp";

export const LINK_CODE_TTL_MS = 10 * 60 * 1000;
const MAX_ACTIVE_CODES = 3;
// A pending identity must be confirmed on the web this soon after the code
// arrived, or it lapses and the user starts over.
export const PENDING_CONFIRM_TTL_MS = 30 * 60 * 1000;
// Confirming a link needs a session created this recently (step-up): a
// stolen long-lived session can't attach a new channel.
export const STEP_UP_MAX_AGE_MS = 10 * 60 * 1000;

export function isFreshSession(
  sessionCreatedAt: Date,
  now: Date = new Date(),
): boolean {
  return now.getTime() - sessionCreatedAt.getTime() <= STEP_UP_MAX_AGE_MS;
}

function requireConfigured(): void {
  if (!isWhatsAppConfigured()) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "WhatsApp is not configured on this deployment.",
    });
  }
}

export function whatsAppChatLink(code: string): string | null {
  const number = digitsOnly(env.WHATSAPP_BUSINESS_NUMBER ?? "");
  if (!number) return null;
  return `https://wa.me/${number}?text=${encodeURIComponent(`LINK ${formatLinkCode(code)}`)}`;
}

export async function getWhatsAppLinkState(
  instanceId: string,
  now: Date = new Date(),
): Promise<WhatsAppLinkState> {
  if (!isWhatsAppConfigured()) return { status: "unavailable" };
  const identities = await db.channelIdentity.findMany({
    where: {
      instanceId,
      kind: WHATSAPP_KIND,
      status: { in: ["active", "pending"] },
    },
    select: {
      id: true,
      status: true,
      displayHint: true,
      linkedAt: true,
      updatedAt: true,
    },
    orderBy: { updatedAt: "desc" },
  });
  const active = identities.find((i) => i.status === "active");
  const pending = identities.find(
    (i) =>
      i.status === "pending" &&
      now.getTime() - i.updatedAt.getTime() <= PENDING_CONFIRM_TTL_MS,
  );
  if (pending) {
    return {
      status: "pending",
      identityId: pending.id,
      displayHint: pending.displayHint,
      replacing: active?.displayHint ?? null,
    };
  }
  if (active) {
    return {
      status: "linked",
      displayHint: active.displayHint,
      linkedAt: active.linkedAt ?? active.updatedAt,
    };
  }
  return { status: "unlinked" };
}

export async function createWhatsAppLinkCode(instanceId: string): Promise<{
  code: string;
  expiresAt: Date;
  chatLink: string | null;
}> {
  requireConfigured();
  const now = new Date();
  const activeCodes = await db.channelLinkCode.count({
    where: {
      instanceId,
      kind: WHATSAPP_KIND,
      usedAt: null,
      expiresAt: { gt: now },
    },
  });
  if (activeCodes >= MAX_ACTIVE_CODES) {
    throw new TRPCError({
      code: "TOO_MANY_REQUESTS",
      message:
        "You already have 3 unused link codes. Use one or wait 10 minutes.",
    });
  }
  const code = generateLinkCode();
  const expiresAt = new Date(now.getTime() + LINK_CODE_TTL_MS);
  await db.channelLinkCode.create({
    data: {
      instanceId,
      kind: WHATSAPP_KIND,
      codeHash: hashLinkCode(WHATSAPP_KIND, code),
      expiresAt,
    },
  });
  return {
    code: formatLinkCode(code),
    expiresAt,
    chatLink: whatsAppChatLink(code),
  };
}

export type ClaimLinkResult =
  | { kind: "pending" }
  | { kind: "already_linked" }
  | { kind: "conflict" }
  | { kind: "invalid" };

// A code arriving from a WhatsApp number. Spends the code (single use) and
// makes the number a PENDING identity of the code's instance; nothing routes
// until the user confirms it on the web. A number active on another account
// is never moved silently.
export async function claimWhatsAppLink(
  waId: string,
  code: string,
  now: Date = new Date(),
): Promise<ClaimLinkResult> {
  const externalUserId = digitsOnly(waId);
  return db.$transaction(async (tx) => {
    const row = await tx.channelLinkCode.findUnique({
      where: { codeHash: hashLinkCode(WHATSAPP_KIND, code) },
      select: {
        id: true,
        instanceId: true,
        kind: true,
        usedAt: true,
        expiresAt: true,
      },
    });
    if (row?.kind !== WHATSAPP_KIND || row.usedAt || row.expiresAt <= now) {
      return { kind: "invalid" } as const;
    }
    const spent = await tx.channelLinkCode.updateMany({
      where: { id: row.id, usedAt: null },
      data: { usedAt: now },
    });
    if (spent.count !== 1) return { kind: "invalid" } as const;

    const existing = await tx.channelIdentity.findUnique({
      where: { kind_externalUserId: { kind: WHATSAPP_KIND, externalUserId } },
      select: { id: true, instanceId: true, status: true },
    });
    if (existing?.status === "active") {
      return existing.instanceId === row.instanceId
        ? ({ kind: "already_linked" } as const)
        : ({ kind: "conflict" } as const);
    }
    await tx.channelIdentity.upsert({
      where: { kind_externalUserId: { kind: WHATSAPP_KIND, externalUserId } },
      create: {
        instanceId: row.instanceId,
        kind: WHATSAPP_KIND,
        externalUserId,
        displayHint: maskWhatsAppNumber(externalUserId),
        status: "pending",
      },
      update: {
        instanceId: row.instanceId,
        displayHint: maskWhatsAppNumber(externalUserId),
        status: "pending",
        linkedAt: null,
        revokedAt: null,
      },
    });
    return { kind: "pending" } as const;
  });
}

// The web half of linking: the signed-in user confirms the pending number on
// a fresh session. One WhatsApp number per account, so confirming replaces
// any number linked before.
export async function confirmWhatsAppLink(
  instanceId: string,
  identityId: string,
  sessionCreatedAt: Date,
  now: Date = new Date(),
): Promise<void> {
  requireConfigured();
  if (!isFreshSession(sessionCreatedAt, now)) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message:
        "For your security, sign in again, then confirm within 10 minutes.",
    });
  }
  await db.$transaction(async (tx) => {
    const confirmed = await tx.channelIdentity.updateMany({
      where: {
        id: identityId,
        instanceId,
        kind: WHATSAPP_KIND,
        status: "pending",
        updatedAt: { gt: new Date(now.getTime() - PENDING_CONFIRM_TTL_MS) },
      },
      data: { status: "active", linkedAt: now },
    });
    if (confirmed.count !== 1) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "That link request expired. Send a new code from WhatsApp.",
      });
    }
    await tx.channelIdentity.updateMany({
      where: {
        instanceId,
        kind: WHATSAPP_KIND,
        status: "active",
        id: { not: identityId },
      },
      data: { status: "revoked", revokedAt: now },
    });
  });
}

export async function rejectWhatsAppLink(
  instanceId: string,
  identityId: string,
): Promise<void> {
  await db.channelIdentity.updateMany({
    where: {
      id: identityId,
      instanceId,
      kind: WHATSAPP_KIND,
      status: "pending",
    },
    data: { status: "revoked", revokedAt: new Date() },
  });
}

export async function unlinkWhatsApp(instanceId: string): Promise<number> {
  const { count } = await db.channelIdentity.updateMany({
    where: {
      instanceId,
      kind: WHATSAPP_KIND,
      status: { in: ["active", "pending"] },
    },
    data: { status: "revoked", revokedAt: new Date() },
  });
  return count;
}
