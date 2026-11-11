import "server-only";
import { TRPCError } from "@trpc/server";
import { env } from "~/env";
import { db } from "~/server/clients/db";
import { isCompanyMember } from "~/server/company/access";

// The one way into a space (docs/bot-office.md, Spaces). Every read and
// write of a space's rows or its HydraDB collection starts here: a
// membership row for this user and this space, looked up on every request,
// so removing someone cuts their access on their next call. Non-members get
// NOT_FOUND, never FORBIDDEN: an outsider doesn't learn the space exists.
//
// The collection name is private to this module. User paths get it only
// through a SpaceMembership; the server jobs that run without a user (the
// feed mirror, which holds a seat row, the space smoke break, and the
// Sources pipeline removing a shared source's copies from the company
// brain) go through spaceCollectionForJob and say so at the call site.
//
// The company brain (company.ts) is a space like any other, except that its
// membership follows the company email rule: a row is created on the first
// visit, and a member who no longer passes isCompanyMember is treated as not
// in it, on every request like a removal.

export type SpaceRole = "owner" | "member";

export type SpaceSummary = {
  id: string;
  name: string;
  ownerUserId: string;
  smokeBreakEnabled: boolean;
  company: boolean;
};

export type SpaceMembership = {
  space: SpaceSummary;
  userId: string;
  role: SpaceRole;
  emailIdeas: boolean;
};

const membershipSelect = {
  role: true,
  emailIdeas: true,
  space: {
    select: {
      id: true,
      name: true,
      ownerUserId: true,
      smokeBreakEnabled: true,
      company: true,
    },
  },
} as const;

async function stillEmployee(userId: string): Promise<boolean> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { email: true, emailVerified: true },
  });
  return isCompanyMember(user);
}

function roleOf(role: string, space: SpaceSummary, userId: string): SpaceRole {
  return role === "owner" || space.ownerUserId === userId ? "owner" : "member";
}

export async function findSpaceMembership(
  userId: string,
  spaceId: string,
): Promise<SpaceMembership | null> {
  if (!userId || !spaceId) return null;
  const row = await db.officeSpaceMember.findUnique({
    where: { spaceId_userId: { spaceId, userId } },
    select: membershipSelect,
  });
  if (!row) return null;
  if (row.space.company && !(await stillEmployee(userId))) return null;
  return {
    space: row.space,
    userId,
    role: roleOf(row.role, row.space, userId),
    emailIdeas: row.emailIdeas,
  };
}

export const SPACE_NOT_FOUND = "That space doesn't exist or you aren't in it.";

export async function requireSpaceMember(
  userId: string,
  spaceId: string,
): Promise<SpaceMembership> {
  const membership = await findSpaceMembership(userId, spaceId);
  if (!membership) {
    throw new TRPCError({ code: "NOT_FOUND", message: SPACE_NOT_FOUND });
  }
  return membership;
}

export function requireSpaceOwner(membership: SpaceMembership): void {
  if (membership.role !== "owner") {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Only the space's owner can do that.",
    });
  }
}

// One HydraDB collection per space: HydraDB applies its permission filters
// only when a request asks for them, so a shared collection would leak the
// first time a request forgot. A collection of its own can't.
function collectionName(spaceId: string): string {
  const prefix = env.HYDRADB_COLLECTION ? `${env.HYDRADB_COLLECTION}_` : "";
  return `${prefix}space_${spaceId}`;
}

export function spaceCollection(membership: SpaceMembership): string {
  return collectionName(membership.space.id);
}

// For server jobs that have no user: the feed mirror (which holds the
// owner's seat row, deleted with the membership) and the space smoke break
// (run by the space's own job). Never call this from a user-facing path,
// with one exception: companyBrainForRemoval (company.ts), which only ever
// deletes the ids an Assistant source's own ledger says it put there, so a
// source can be cleaned out of the company brain after its owner left.
export function spaceCollectionForJob(space: { id: string }): string {
  return collectionName(space.id);
}

export type SpaceListItem = {
  id: string;
  name: string;
  role: SpaceRole;
  ownerName: string;
  memberCount: number;
  joinedAt: string;
  company: boolean;
};

export async function listSpacesForUser(
  userId: string,
): Promise<SpaceListItem[]> {
  const rows = await db.officeSpaceMember.findMany({
    where: { userId },
    orderBy: { joinedAt: "asc" },
    select: {
      role: true,
      joinedAt: true,
      space: {
        select: {
          id: true,
          name: true,
          ownerUserId: true,
          smokeBreakEnabled: true,
          company: true,
          owner: { select: { name: true } },
          _count: { select: { members: true } },
        },
      },
    },
  });
  const employee = rows.some((row) => row.space.company)
    ? await stillEmployee(userId)
    : false;
  return rows
    .filter((row) => !row.space.company || employee)
    .map((row) => ({
      id: row.space.id,
      name: row.space.name,
      role: roleOf(row.role, row.space, userId),
      ownerName: row.space.owner.name,
      memberCount: row.space._count.members,
      joinedAt: row.joinedAt.toISOString(),
      company: row.space.company,
    }));
}
