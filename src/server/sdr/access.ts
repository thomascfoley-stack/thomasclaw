import "server-only";

import { env } from "~/env";
import {
  emailDomain,
  isDomainLockActive,
  parseCsvList,
} from "~/server/auth-gate";

// Who may open the SDR command center. Used by sdrProcedure (trpc.ts), the
// page and the dashboard layout (navbar icon). Unlike Radar there is no
// default domain: the SDR acts as its operator in Monaco and Linear, so
// nobody is in until SDR_ALLOWED_EMAILS (or SDR_ALLOWED_EMAIL_DOMAINS) names
// them, and nothing is reachable while SDR_ENABLED is off.

export type SdrUserLike = { email: string; emailVerified: boolean };

export type SdrAccessConfig = {
  enabled: boolean;
  domains: readonly string[];
  emails: readonly string[];
  requireVerified: boolean;
  requireAuthLock: boolean;
  authLockOn: boolean;
};

export type SdrAccessDecision =
  | { allowed: true }
  | {
      allowed: false;
      reason:
        | "disabled"
        | "no_user"
        | "email_not_allowed"
        | "unverified"
        | "auth_lock_off";
    };

/** Pure: the gate itself, with every input passed in. */
export function decideSdrAccess(
  user: SdrUserLike | null | undefined,
  cfg: SdrAccessConfig,
): SdrAccessDecision {
  if (!cfg.enabled) return { allowed: false, reason: "disabled" };
  if (!user?.email) return { allowed: false, reason: "no_user" };
  const email = user.email.trim().toLowerCase();
  const domain = emailDomain(email);
  const listed =
    cfg.emails.some((e) => e.toLowerCase() === email) ||
    (domain !== null && cfg.domains.some((d) => d.toLowerCase() === domain));
  if (!listed) return { allowed: false, reason: "email_not_allowed" };
  if (cfg.requireVerified && user.emailVerified !== true) {
    return { allowed: false, reason: "unverified" };
  }
  if (cfg.requireAuthLock && !cfg.authLockOn) {
    return { allowed: false, reason: "auth_lock_off" };
  }
  return { allowed: true };
}

// The kill switch: off unless SDR_ENABLED is exactly "true". Every route,
// procedure and run checks it.
export function isSdrEnabled(): boolean {
  return env.SDR_ENABLED === "true";
}

export function sdrAccessConfigFromEnv(): SdrAccessConfig {
  return {
    enabled: isSdrEnabled(),
    domains: parseCsvList(env.SDR_ALLOWED_EMAIL_DOMAINS),
    emails: parseCsvList(env.SDR_ALLOWED_EMAILS),
    requireVerified: env.NODE_ENV !== "development",
    requireAuthLock: env.NODE_ENV === "production",
    authLockOn: isDomainLockActive({
      flag: env.AUTH_DOMAIN_LOCK,
      gate: {
        domains: parseCsvList(env.ALLOWED_EMAIL_DOMAINS),
        emails: parseCsvList(env.ALLOWED_EMAILS),
      },
    }),
  };
}

export function sdrAccessDecision(
  user: SdrUserLike | null | undefined,
): SdrAccessDecision {
  return decideSdrAccess(user, sdrAccessConfigFromEnv());
}

export function isSdrUser(user: SdrUserLike | null | undefined): boolean {
  return sdrAccessDecision(user).allowed;
}
