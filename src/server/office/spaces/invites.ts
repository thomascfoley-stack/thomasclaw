import "server-only";
import { TRPCError } from "@trpc/server";
import { env } from "~/env";
import { db } from "~/server/clients/db";
import { normalizeEmail } from "~/server/knowledge/people";
import { recordActivityForUser } from "~/server/api/routers/trustclaw/activity-memory";
import { type SpaceMembership } from "./access";
import {
  hashInviteCode,
  INVITE_TTL_DAYS,
  isInviteCode,
  newInviteCode,
} from "./invite-code";
import { firstName, logSpaceEvent } from "./log";

// Invites: single-use, tied to one email, valid for 7 days. Only a signed-in
// account with that exact email can accept, and outside development the
// email has to be verified (Google sign-in, or a verified password account).

const DAY_MS = 24 * 60 * 60 * 1000;

export type InvitePreview =
  | { ok: false; reason: "unknown" | "expired" | "used" | "revoked" }
  | {
      ok: true;
      spaceId: string;
      spaceName: string;
      email: string;
      invitedBy: string;
      expiresAt: string;
      members: { name: string; role: string }[];
      seatedBots: number;
      alreadyMember: boolean;
      emailMatches: boolean;
    };

export async function createInvite(params: {
  membership: SpaceMembership;
  email: string;
  now?: Date;
}): Promise<{ code: string; email: string; expiresAt: Date }> {
  const email = normalizeEmail(params.email);
  if (!email) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "That doesn't look like an email address.",
    });
  }
  const now = params.now ?? new Date();
  const { space, userId } = params.membership;
  const existing = await db.officeSpaceMember.findFirst({
    where: { spaceId: space.id, user: { email } },
    select: { id: true },
  });
  if (existing) {
    throw new TRPCError({
      code: "CONFLICT",
      message: "They're already in this space.",
    });
  }
  const { code, codeHash, codeHint } = newInviteCode();
  const expiresAt = new Date(now.getTime() + INVITE_TTL_DAYS * DAY_MS);
  // One live invite per email: a new one replaces the older code.
  await db.officeSpaceInvite.updateMany({
    where: { spaceId: space.id, email, acceptedAt: null, revokedAt: null },
    data: { revokedAt: now },
  });
  await db.officeSpaceInvite.create({
    data: {
      spaceId: space.id,
      email,
      codeHash,
      codeHint,
      invitedBy: userId,
      expiresAt,
    },
  });
  const inviter = await db.user.findUnique({
    where: { id: userId },
    select: { name: true },
  });
  await logSpaceEvent(space.id, {
    userId,
    kind: "invited",
    label: `${firstName(inviter?.name)} invited ${email}`,
  });
  recordActivityForUser(userId, {
    kind: "space",
    title: `Invited ${email} to the ${space.name} space`,
    key: `space_invite_${space.id}_${email}`,
  });
  return { code, email, expiresAt };
}

async function inviteByCode(code: string) {
  if (!isInviteCode(code)) return null;
  return db.officeSpaceInvite.findUnique({
    where: { codeHash: hashInviteCode(code) },
    select: {
      id: true,
      spaceId: true,
      email: true,
      expiresAt: true,
      acceptedAt: true,
      revokedAt: true,
      invitedBy: true,
      space: {
        select: {
          name: true,
          members: {
            select: {
              userId: true,
              role: true,
              user: { select: { name: true } },
            },
          },
          _count: { select: { seats: true } },
        },
      },
    },
  });
}

export async function previewInvite(params: {
  code: string;
  user: { id: string; email: string };
  now?: Date;
}): Promise<InvitePreview> {
  const invite = await inviteByCode(params.code);
  const now = params.now ?? new Date();
  if (!invite) return { ok: false, reason: "unknown" };
  if (invite.revokedAt) return { ok: false, reason: "revoked" };
  if (invite.acceptedAt) return { ok: false, reason: "used" };
  if (invite.expiresAt.getTime() < now.getTime()) {
    return { ok: false, reason: "expired" };
  }
  const inviter = await db.user.findUnique({
    where: { id: invite.invitedBy },
    select: { name: true },
  });
  return {
    ok: true,
    spaceId: invite.spaceId,
    spaceName: invite.space.name,
    email: invite.email,
    invitedBy: inviter?.name ?? "A member",
    expiresAt: invite.expiresAt.toISOString(),
    members: invite.space.members.map((m) => ({
      name: m.user.name,
      role: m.role,
    })),
    seatedBots: invite.space._count.seats,
    alreadyMember: invite.space.members.some((m) => m.userId === params.user.id),
    emailMatches: normalizeEmail(params.user.email) === invite.email,
  };
}

export function inviteNeedsVerifiedEmail(): boolean {
  return env.NODE_ENV !== "development";
}

export async function acceptInvite(params: {
  code: string;
  user: { id: string; email: string; emailVerified: boolean; name: string };
  now?: Date;
}): Promise<{ spaceId: string; spaceName: string }> {
  const now = params.now ?? new Date();
  const invite = await inviteByCode(params.code);
  const gone = new TRPCError({
    code: "NOT_FOUND",
    message: "This invite link isn't valid any more. Ask for a new one.",
  });
  if (!invite || invite.revokedAt || invite.acceptedAt) throw gone;
  if (invite.expiresAt.getTime() < now.getTime()) throw gone;
  if (normalizeEmail(params.user.email) !== invite.email) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: `This invite is for ${invite.email}. Sign in with that account to accept it.`,
    });
  }
  if (inviteNeedsVerifiedEmail() && !params.user.emailVerified) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message:
        "Your email isn't verified. Sign in with Google (or verify your email) and open the link again.",
    });
  }
  // Single use: the claim is conditional on the row still being open.
  const claimed = await db.officeSpaceInvite.updateMany({
    where: { id: invite.id, acceptedAt: null, revokedAt: null },
    data: { acceptedAt: now, acceptedBy: params.user.id },
  });
  if (claimed.count === 0) throw gone;
  await db.officeSpaceMember.upsert({
    where: { spaceId_userId: { spaceId: invite.spaceId, userId: params.user.id } },
    create: { spaceId: invite.spaceId, userId: params.user.id, role: "member" },
    update: {},
  });
  await logSpaceEvent(invite.spaceId, {
    userId: params.user.id,
    kind: "joined",
    label: `${firstName(params.user.name)} joined (invited by ${
      invite.space.members.find((m) => m.userId === invite.invitedBy)?.user
        .name ?? "a member"
    })`,
  });
  recordActivityForUser(params.user.id, {
    kind: "space",
    title: `Joined the ${invite.space.name} space`,
    key: `space_member_${invite.spaceId}`,
  });
  return { spaceId: invite.spaceId, spaceName: invite.space.name };
}

export async function listOpenInvites(membership: SpaceMembership) {
  const rows = await db.officeSpaceInvite.findMany({
    where: {
      spaceId: membership.space.id,
      acceptedAt: null,
      revokedAt: null,
      expiresAt: { gt: new Date() },
    },
    orderBy: { createdAt: "desc" },
    select: { id: true, email: true, codeHint: true, expiresAt: true },
  });
  return rows.map((r) => ({
    id: r.id,
    email: r.email,
    codeHint: r.codeHint,
    expiresAt: r.expiresAt.toISOString(),
  }));
}

export async function revokeInvite(params: {
  membership: SpaceMembership;
  inviteId: string;
}): Promise<void> {
  const { space, userId } = params.membership;
  const result = await db.officeSpaceInvite.updateMany({
    where: { id: params.inviteId, spaceId: space.id, acceptedAt: null },
    data: { revokedAt: new Date() },
  });
  if (result.count === 0) {
    throw new TRPCError({ code: "NOT_FOUND", message: "No such invite." });
  }
  await logSpaceEvent(space.id, {
    userId,
    kind: "invited",
    label: "An invite was withdrawn",
  });
}
