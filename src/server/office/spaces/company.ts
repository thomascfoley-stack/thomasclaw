import "server-only";
import { TRPCError } from "@trpc/server";
import { db } from "~/server/clients/db";
import { companyName, isCompanyMember } from "~/server/company/access";
import {
  findSpaceMembership,
  spaceCollectionForJob,
  type SpaceMembership,
} from "./access";
import { firstName, logSpaceEvent } from "./log";
import { searchSpace, type SpaceSearchHit } from "./search";

// The company brain: one space every employee is in (docs/bot-office.md,
// Company brain). It is an ordinary space (same collection rules, provenance,
// delete and log) whose membership follows isCompanyMember instead of
// invites: the first visit by an employee (the Office, the spaces list, an
// agent run) creates their member row, and access.ts drops anyone who no
// longer passes. Reading it is automatic; adding to it is always a choice
// (a share, a chat answer, a memory, or the agent on the user's request).
//
// The space is created on the first employee's first visit, owned by the
// oldest employee account (the person who set the app up), with its smoke
// break off: a nightly email to the whole company is the owner's call.
// Members who join on their own get no smoke-break email until they opt in.

type EmployeeLike = {
  id: string;
  email: string;
  emailVerified: boolean;
  name?: string | null;
};

let cachedSpaceId: string | null = null;
const knownMembers = new Set<string>();

async function findCompanySpaceId(): Promise<string | null> {
  if (cachedSpaceId) return cachedSpaceId;
  const row = await db.officeSpace.findFirst({
    where: { company: true },
    select: { id: true },
  });
  cachedSpaceId = row?.id ?? null;
  return cachedSpaceId;
}

async function oldestEmployeeId(fallback: string): Promise<string> {
  const users = await db.user.findMany({
    where: { emailVerified: true },
    orderBy: { createdAt: "asc" },
    select: { id: true, email: true, emailVerified: true },
    take: 500,
  });
  return users.find((user) => isCompanyMember(user))?.id ?? fallback;
}

async function createCompanySpace(firstVisitor: string): Promise<string> {
  const ownerUserId = await oldestEmployeeId(firstVisitor);
  try {
    const space = await db.officeSpace.create({
      data: {
        name: companyName(),
        company: true,
        ownerUserId,
        smokeBreakEnabled: false,
        members: { create: { userId: ownerUserId, role: "owner" } },
      },
      select: { id: true },
    });
    await logSpaceEvent(space.id, {
      userId: ownerUserId,
      kind: "created",
      label: `The ${companyName()} company brain opened`,
    });
    return space.id;
  } catch (error) {
    // Another request created it first: the partial unique index allows one.
    const row = await db.officeSpace.findFirst({
      where: { company: true },
      select: { id: true },
    });
    if (row) return row.id;
    throw error;
  }
}

// Make sure an employee is in the company brain; returns its space id, or
// null for anyone who isn't an employee. Cheap after the first call per
// process (the space id and the members already seen are cached).
export async function ensureCompanyMembership(
  user: EmployeeLike | null | undefined,
): Promise<string | null> {
  if (!user || !isCompanyMember(user)) return null;
  const known = await findCompanySpaceId();
  if (known && knownMembers.has(user.id)) return known;
  const spaceId = known ?? (await createCompanySpace(user.id));
  cachedSpaceId = spaceId;
  const created = await db.officeSpaceMember.createMany({
    data: [{ spaceId, userId: user.id, role: "member", emailIdeas: false }],
    skipDuplicates: true,
  });
  if (created.count > 0) {
    await logSpaceEvent(spaceId, {
      userId: user.id,
      kind: "joined",
      label: `${firstName(user.name)} joined`,
    });
  }
  knownMembers.add(user.id);
  return spaceId;
}

export async function ensureCompanyMembershipForUserId(
  userId: string,
): Promise<string | null> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, emailVerified: true, name: true },
  });
  return ensureCompanyMembership(user);
}

// For the Assistant Sources pipeline's removals (a server job): the company
// brain's collection without a membership, so what a former employee's
// source put there can still be taken out. Writes never use this; they go
// through the owner's membership. Null when there is no company brain.
export async function companyBrainForRemoval(): Promise<{
  spaceId: string;
  collection: string;
} | null> {
  const spaceId = await findCompanySpaceId();
  return spaceId
    ? { spaceId, collection: spaceCollectionForJob({ id: spaceId }) }
    : null;
}

export const NOT_AN_EMPLOYEE = `The company brain is for ${companyName()} accounts.`;

// The caller's membership of the company brain, joining on the way; throws
// NOT_FOUND for anyone who isn't an employee, like any space they aren't in.
export async function requireCompanyMembership(
  user: EmployeeLike,
): Promise<SpaceMembership> {
  const spaceId = await ensureCompanyMembership(user);
  const membership = spaceId
    ? await findSpaceMembership(user.id, spaceId)
    : null;
  if (!membership) {
    throw new TRPCError({ code: "NOT_FOUND", message: NOT_AN_EMPLOYEE });
  }
  return membership;
}

export function companyOnlyRule(action: "leave" | "remove" | "invite"): string {
  const name = companyName();
  if (action === "invite") {
    return `Everyone with a ${name} account joins the company brain on their own; there's nobody to invite.`;
  }
  if (action === "remove") {
    return `Company brain membership follows the ${name} account, so nobody can be removed by hand.`;
  }
  return `Everyone at ${name} is in the company brain. What you add to it is always your choice.`;
}

// The viewer's membership of the company brain, if there is one and they
// are in it. Read-only: unlike ensureCompanyMembership it never joins.
export async function companyMembershipFor(
  userId: string,
): Promise<SpaceMembership | null> {
  const spaceId = await findCompanySpaceId();
  return spaceId ? findSpaceMembership(userId, spaceId) : null;
}

export type CompanyRecall = { space: string; hits: SpaceSearchHit[] };

const RECALL_HITS = 4;

// Per-turn recall from the company brain, next to the user's own memory
// recall. Never throws: a turn still answers without it.
export async function recallCompanyBrain(
  userId: string,
  query: string,
): Promise<CompanyRecall | null> {
  const text = query.trim();
  if (!text) return null;
  try {
    const spaceId = await findCompanySpaceId();
    if (!spaceId) return null;
    const membership = await findSpaceMembership(userId, spaceId);
    if (!membership) return null;
    const hits = await searchSpace({
      membership,
      query: text.slice(0, 1_000),
      maxResults: RECALL_HITS,
      mode: "fast",
    });
    return hits.length ? { space: membership.space.name, hits } : null;
  } catch (error) {
    console.error(
      `[company-brain] recall failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    return null;
  }
}
