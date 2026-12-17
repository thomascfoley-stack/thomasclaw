// Pure sign-up / sign-in gate decisions for Better Auth (src/server/auth.ts)
// and the Radar access gate (src/server/radar/access.ts). No env access here:
// callers pass every value in, so each branch is unit-testable.

/** Split a comma-separated env value: trim, lower-case, dedupe, drop empty. */
export function parseCsvList(v: string | undefined): string[] {
  if (!v) return [];
  return Array.from(
    new Set(
      v
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean),
    ),
  );
}

export type EmailGate = {
  domains: readonly string[];
  emails: readonly string[];
};

/** The lower-cased part after the last "@", or null when there is none. */
export function emailDomain(email: string): string | null {
  const e = email.trim().toLowerCase();
  const at = e.lastIndexOf("@");
  if (at <= 0 || at === e.length - 1) return null;
  return e.slice(at + 1);
}

/** Exact address OR domain match, case-insensitive. */
export function isEmailAllowed(email: string, gate: EmailGate): boolean {
  const e = email.trim().toLowerCase();
  if (!e) return false;
  if (gate.emails.some((x) => x.toLowerCase() === e)) return true;
  const domain = emailDomain(e);
  if (!domain) return false;
  return gate.domains.some((d) => d.toLowerCase() === domain);
}

/** Override 7: sign-in is gated whenever ALLOWED_EMAIL_DOMAINS is non-empty. */
export function isSignInGateActive(gate: EmailGate): boolean {
  return gate.domains.length > 0;
}

/**
 * AUTH_DOMAIN_LOCK is only honoured with at least one allowed domain; a flag
 * with no domains is inactive (auth.ts warns at startup) so nobody is locked out.
 */
export function isDomainLockActive(a: {
  flag: string | undefined;
  gate: EmailGate;
}): boolean {
  return a.flag === "true" && a.gate.domains.length > 0;
}

export const PASSWORD_AUTH_PATHS: readonly string[] = [
  "/sign-in/email",
  "/sign-in/username",
  "/sign-up/email",
];

export function isPasswordAuthPath(path: string | null | undefined): boolean {
  return !!path && PASSWORD_AUTH_PATHS.includes(path);
}

export type GateCode =
  | "sso_only"
  | "domain_not_allowed"
  | "signup_restricted"
  | "unverified_email"
  | "link_blocked";

export type GateDecision =
  | { allowed: true }
  | { allowed: false; code: GateCode };

const ALLOW: GateDecision = { allowed: true };
const deny = (code: GateCode): GateDecision => ({ allowed: false, code });

/**
 * Account creation (databaseHooks.user.create.before).
 * - SSO-only or the domain lock: password sign-up is refused for every email.
 * - Sign-in gate active: an address that could never sign in is not created.
 * - SSO sign-up needs a provider-verified email: its real owner would later
 *   be let into an account that somebody else made with it.
 * - Lock: it also needs an allowed one; the invite code does not bypass it.
 * - Otherwise the legacy SIGNUP_RESTRICTED gate, unchanged.
 */
export function decideSignUp(a: {
  email: string;
  emailVerified: boolean;
  path: string | null;
  inviteCodeValid: boolean;
  signupRestricted: boolean;
  ssoOnly: boolean;
  lock: boolean;
  gate: EmailGate;
}): GateDecision {
  if ((a.ssoOnly || a.lock) && isPasswordAuthPath(a.path)) {
    return deny("sso_only");
  }
  if (isSignInGateActive(a.gate) && !isEmailAllowed(a.email, a.gate)) {
    return deny("domain_not_allowed");
  }
  if (!isPasswordAuthPath(a.path) && !a.emailVerified) {
    return deny("unverified_email");
  }
  if (a.lock) {
    if (!isEmailAllowed(a.email, a.gate)) return deny("domain_not_allowed");
    return ALLOW;
  }
  if (!a.signupRestricted) return ALLOW;
  if (a.inviteCodeValid || isEmailAllowed(a.email, a.gate)) return ALLOW;
  return deny("signup_restricted");
}

/** Session creation (databaseHooks.session.create.before), on every path. */
export function decideSignIn(a: {
  email: string | null;
  emailVerified: boolean;
  path: string | null;
  ssoOnly: boolean;
  gateActive: boolean;
  lock: boolean;
  gate: EmailGate;
}): GateDecision {
  if (a.ssoOnly && isPasswordAuthPath(a.path)) return deny("sso_only");
  if (a.gateActive && (!a.email || !isEmailAllowed(a.email, a.gate))) {
    return deny("domain_not_allowed");
  }
  if (a.lock && !a.emailVerified) return deny("unverified_email");
  return ALLOW;
}

/**
 * An SSO account may not be linked onto a user that has a password account
 * with an unverified email. Anyone can register with someone else's address;
 * linking would put its real owner inside an account whose password the
 * stranger knows. Somebody who is signed in to the account may connect one
 * from Settings (connectedByUser).
 */
export function decideAccountLink(a: {
  providerId: string;
  userHasCredentialAccount: boolean;
  userEmailVerified: boolean;
  connectedByUser?: boolean;
}): GateDecision {
  if (a.providerId === "credential" || a.connectedByUser) return ALLOW;
  if (a.userHasCredentialAccount && !a.userEmailVerified) {
    return deny("link_blocked");
  }
  return ALLOW;
}

/**
 * The emailVerified value to store for a Google profile. Lock off: Google's
 * claim. Lock on: the claim AND a Workspace `hd` in the allowed domains (or an
 * explicitly allowed address), so a consumer Google account arrives unverified.
 */
export function googleEmailVerified(a: {
  emailVerifiedClaim: boolean | undefined;
  hd: string | undefined;
  email: string;
  lock: boolean;
  gate: EmailGate;
}): boolean {
  const claim = a.emailVerifiedClaim === true;
  if (!a.lock) return claim;
  if (!claim) return false;
  const hd = a.hd?.trim().toLowerCase();
  if (hd && a.gate.domains.some((d) => d.toLowerCase() === hd)) return true;
  const email = a.email.trim().toLowerCase();
  return a.gate.emails.some((e) => e.toLowerCase() === email);
}

export type GateMessageLabels = {
  domainsLabel: string;
  restrictionMessage: string;
  ssoLabel?: string;
};

export function gateMessage(code: GateCode, a: GateMessageLabels): string {
  switch (code) {
    case "domain_not_allowed":
      return a.domainsLabel
        ? `Sign-in is limited to ${a.domainsLabel} accounts.`
        : "Sign-in is restricted on this instance.";
    case "sso_only":
      return `Password sign-in is disabled. Use ${a.ssoLabel ?? "Google or Vercel"}.`;
    case "signup_restricted":
      return a.restrictionMessage;
    case "unverified_email":
      return "Verify your email by signing in with Google first.";
    case "link_blocked":
      return `This email already has a password account. Sign in with the password, then connect ${a.ssoLabel ?? "Google"} in Settings.`;
  }
}

/**
 * How the session hook reports a denial. Password endpoints get a thrown
 * error (the form shows the message). Every other path (the OAuth callback)
 * returns false, which Better Auth turns into
 * /login?error=unable_to_create_session.
 */
export function sessionHookResult(
  d: GateDecision,
  path: string | null,
  labels: GateMessageLabels = { domainsLabel: "", restrictionMessage: "" },
):
  | { kind: "allow" }
  | { kind: "throw"; message: string }
  | { kind: "deny_silently" } {
  if (d.allowed) return { kind: "allow" };
  if (isPasswordAuthPath(path)) {
    return { kind: "throw", message: gateMessage(d.code, labels) };
  }
  return { kind: "deny_silently" };
}

/** "@a.com, @b.com" for messages; empty when no domain is configured. */
export function domainsLabel(gate: EmailGate): string {
  return gate.domains.map((d) => `@${d}`).join(", ");
}
