import "server-only";

import { env } from "~/env";
import { parseCsvList } from "~/server/auth-gate";
import { db } from "~/server/clients/db";
import {
  decideRadarAccess,
  radarAccessConfigFromEnv,
  type RadarUserLike,
} from "~/server/radar/access";

// Who counts as an employee: the people who share the company brain and run
// on the company's model keys. It is Radar's rule (a verified email on an
// allowed domain or list, and the auth domain lock in production) with the
// company's own lists, so a contractor can be on one without the other.

export const COMPANY_DEFAULT_DOMAINS = "hydradb.com";
export const COMPANY_DEFAULT_NAME = "HydraDB";

export function companyName(): string {
  const name = env.COMPANY_NAME?.trim();
  return name && name.length > 0 ? name : COMPANY_DEFAULT_NAME;
}

export function isCompanyMember(
  user: RadarUserLike | null | undefined,
): boolean {
  const domains = parseCsvList(env.COMPANY_EMAIL_DOMAINS);
  return decideRadarAccess(user, {
    ...radarAccessConfigFromEnv(),
    domains: domains.length ? domains : parseCsvList(COMPANY_DEFAULT_DOMAINS),
    emails: parseCsvList(env.COMPANY_ALLOWED_EMAILS),
  }).allowed;
}

// For server paths that hold only a user id (agent runs, jobs).
export async function isCompanyUserId(userId: string): Promise<boolean> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { email: true, emailVerified: true },
  });
  return isCompanyMember(user);
}
