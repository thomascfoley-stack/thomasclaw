import "server-only";
import { TRPCError } from "@trpc/server";
import { env } from "~/env";
import { db } from "~/server/clients/db";
import { normalizeEmail } from "~/server/knowledge/people";
import type { MemoryClient } from "~/server/memory";
import { recordActivityForUser } from "~/server/api/routers/trustclaw/activity-memory";
import { type SpaceMembership } from "./access";
import {
  hashInviteCode,
  INVITE_TTL_DAYS,
  isInviteCode,
  newInviteCode,
} from "./invite-code";
import { firstName, logSpaceEvent } from "./log";

// Invites. The owner makes a link for one person or up to a number of them; it
// is valid for 7 days and whoever opens it signed in can join, because an
// account needs no more than a username. Links made before that were tied to an
// email: only the account with that exact address can use one, and outside
// development the address has to be verified. The company space is joined by
// its own rule (company.ts), never by a link.

const DAY_MS = 24 * 60 * 60 * 1000;

export type InvitePreview =
  | { ok: false; reason: "unknown" | "expired" | "used" | "revoked" }
  | {
      ok: true;
      spaceId: string;
      spaceName: string;
      // Only on an invite tied to one, and only to the person it is for.
      email: string | null;
      invitedBy: string;
      expiresAt: string;
      members: { name: string; role: string }[];
      seatedBots: number;
      alreadyMember: boolean;
      emailMatches: boolean;
    };

export async function createInviteLink(params: {
  membership: SpaceMembership;
  maxUses: number;
  now?: Date;
}): Promise<{ code: string; expiresAt: Date }> {
  const now = params.now ?? new Date();
  const { maxUses } = params;
  const { space, userId } = params.membership;
  const { code, codeHash, codeHint } = newInviteCode();
  const expiresAt = new Date(now.getTime() + INVITE_TTL_DAYS * DAY_MS);
  await db.officeSpaceInvite.create({
    data: {
      spaceId: space.id,
      maxUses,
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
  const people = maxUses === 1 ? "one person" : `up to ${maxUses} people`;
  await logSpaceEvent(space.id, {
    userId,
    kind: "invited",
    label: `${firstName(inviter?.name)} made an invite link for ${people}`,
  });
  recordActivityForUser(userId, {
    kind: "space",
    title: `Made an invite link for the ${space.name} space`,
    key: `space_invite_${space.id}_${codeHint}`,
  });
  return { code, expiresAt };
}

async function inviteByCode(code: string) {
  if (!isInviteCode(code)) return null;
  const invite = await db.officeSpaceInvite.findUnique({
    where: { codeHash: hashInviteCode(code) },
    select: {
      id: true,
      spaceId: true,
      email: true,
      maxUses: true,
      useCount: true,
      expiresAt: true,
      acceptedAt: true,
      revokedAt: true,
      invitedBy: true,
      space: {
        select: {
          name: true,
          company: true,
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
  return invite && !invite.space.company ? invite : null;
}

type Invite = NonNullable<Awaited<ReturnType<typeof inviteByCode>>>;

// Why nobody can join with it any more. One without a number is for one person.
function closedReason(
  invite: Invite,
  now: Date,
): "expired" | "used" | "revoked" | null {
  if (invite.revokedAt) return "revoked";
  if (invite.acceptedAt || invite.useCount >= (invite.maxUses ?? 1)) {
    return "used";
  }
  return invite.expiresAt <= now ? "expired" : null;
}

export async function previewInvite(params: {
  code: string;
  user: { id: string; email: string };
  now?: Date;
}): Promise<InvitePreview> {
  const invite = await inviteByCode(params.code);
  if (!invite) return { ok: false, reason: "unknown" };
  const alreadyMember = invite.space.members.some(
    (m) => m.userId === params.user.id,
  );
  const closed = closedReason(invite, params.now ?? new Date());
  if (closed && !alreadyMember) return { ok: false, reason: closed };
  const inviter = await db.user.findUnique({
    where: { id: invite.invitedBy },
    select: { name: true },
  });
  const emailMatches = isFor(invite, params.user);
  return {
    ok: true,
    spaceId: invite.spaceId,
    spaceName: invite.space.name,
    email: emailMatches ? invite.email : null,
    invitedBy: inviter?.name ?? "A member",
    expiresAt: invite.expiresAt.toISOString(),
    members: invite.space.members.map((m) => ({
      name: m.user.name,
      role: m.role,
    })),
    seatedBots: invite.space._count.seats,
    alreadyMember,
    emailMatches,
  };
}

function isFor(invite: { email: string | null }, user: { email: string }) {
  return invite.email === null || normalizeEmail(user.email) === invite.email;
}

export function inviteNeedsVerifiedEmail(): boolean {
  return env.NODE_ENV !== "development";
}

export async function acceptInvite(params: {
  code: string;
  user: { id: string; email: string; emailVerified: boolean; name: string };
  now?: Date;
}): Promise<{ spaceId: string; spaceName: string }> {
  const { user } = params;
  const now = params.now ?? new Date();
  const invite = await inviteByCode(params.code);
  const gone = new TRPCError({
    code: "NOT_FOUND",
    message: "This invite link isn't valid any more. Ask for a new one.",
  });
  if (!invite) throw gone;
  const joined = { spaceId: invite.spaceId, spaceName: invite.space.name };
  if (invite.space.members.some((m) => m.userId === user.id)) return joined;
  if (closedReason(invite, now)) throw gone;
  if (!isFor(invite, user)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message:
        "This invite is for another email address. Sign in with the account that has it, or ask for an invite link.",
    });
  }
  if (
    invite.email !== null &&
    inviteNeedsVerifiedEmail() &&
    !user.emailVerified
  ) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message:
        "This invite needs a verified email, and yours isn't. Ask for an invite link instead.",
    });
  }
  // The member row first: a second click by the same person waits for it, finds
  // them in, and doesn't cost the link another use.
  const isNew = await db.$transaction(async (tx) => {
    const added = await tx.officeSpaceMember.createMany({
      data: [{ spaceId: invite.spaceId, userId: user.id, role: "member" }],
      skipDuplicates: true,
    });
    if (added.count === 0) return false;
    const claimed = await tx.officeSpaceInvite.updateMany({
      where: {
        id: invite.id,
        revokedAt: null,
        acceptedAt: null,
        expiresAt: { gt: now },
        useCount: { lt: invite.maxUses ?? 1 },
      },
      data: {
        useCount: { increment: 1 },
        ...(invite.email === null
          ? {}
          : { acceptedAt: now, acceptedBy: user.id }),
      },
    });
    if (claimed.count === 0) throw gone;
    return true;
  });
  if (!isNew) return joined;
  const inviter = invite.space.members.find(
    (m) => m.userId === invite.invitedBy,
  );
  await logSpaceEvent(invite.spaceId, {
    userId: user.id,
    kind: "joined",
    label: `${firstName(user.name)} joined (invited by ${inviter?.user.name ?? "a member"})`,
  });
  recordActivityForUser(user.id, {
    kind: "space",
    title: `Joined the ${invite.space.name} space`,
    key: `space_member_${invite.spaceId}`,
  });
  return joined;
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
    select: {
      id: true,
      email: true,
      codeHint: true,
      maxUses: true,
      useCount: true,
      expiresAt: true,
    },
  });
  return rows
    .map((row) => ({
      ...row,
      maxUses: row.maxUses ?? 1,
      expiresAt: row.expiresAt.toISOString(),
    }))
    .filter((row) => row.useCount < row.maxUses);
}

// When somebody is removed: a link doesn't say who it was given to, so all of
// the space's links stop working, with the invites to their address and those
// they made themselves.
export async function revokeInvitesOf(
  tx: MemoryClient,
  spaceId: string,
  user: { id: string; email: string },
): Promise<void> {
  const email = normalizeEmail(user.email);
  await tx.officeSpaceInvite.updateMany({
    where: {
      spaceId,
      acceptedAt: null,
      revokedAt: null,
      OR: [
        { email: null },
        { invitedBy: user.id },
        ...(email ? [{ email }] : []),
      ],
    },
    data: { revokedAt: new Date() },
  });
}

export async function revokeInvite(params: {
  membership: SpaceMembership;
  inviteId: string;
}): Promise<void> {
  const { space, userId } = params.membership;
  const result = await db.officeSpaceInvite.updateMany({
    where: {
      id: params.inviteId,
      spaceId: space.id,
      acceptedAt: null,
      revokedAt: null,
    },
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
