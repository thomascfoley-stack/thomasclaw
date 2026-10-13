import "server-only";

import { env } from "~/env";
import {
  emailDomain,
  isDomainLockActive,
  parseCsvList,
} from "~/server/auth-gate";

// Who may open Competitor Radar (D12). Used by radarProcedure (trpc.ts), the
// Radar page and the dashboard layout (navbar tab visibility).

export type RadarUserLike = { email: string; emailVerified: boolean };

export type RadarAccessConfig = {
  domains: readonly string[];
  emails: readonly string[];
  requireVerified: boolean;
  requireAuthLock: boolean;
  authLockOn: boolean;
};

export type RadarAccessDecision =
  | { allowed: true }
  | {
      allowed: false;
      reason: "no_user" | "email_not_allowed" | "unverified" | "auth_lock_off";
    };

export const RADAR_DEFAULT_ALLOWED_DOMAINS = "hydradb.com";

/** Pure: the gate itself, with every input passed in. */
export function decideRadarAccess(
  user: RadarUserLike | null | undefined,
  cfg: RadarAccessConfig,
): RadarAccessDecision {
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

export function radarAccessConfigFromEnv(): RadarAccessConfig {
  // An empty RADAR_ALLOWED_EMAIL_DOMAINS falls back to the default too, so a
  // blank env value never opens Radar to "no domain" by accident.
  const domains = parseCsvList(env.RADAR_ALLOWED_EMAIL_DOMAINS);
  return {
    domains: domains.length
      ? domains
      : parseCsvList(RADAR_DEFAULT_ALLOWED_DOMAINS),
    emails: parseCsvList(env.RADAR_ALLOWED_EMAILS),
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

export function radarAccessDecision(
  user: RadarUserLike | null | undefined,
): RadarAccessDecision {
  return decideRadarAccess(user, radarAccessConfigFromEnv());
}

export function isRadarUser(user: RadarUserLike | null | undefined): boolean {
  return radarAccessDecision(user).allowed;
}
