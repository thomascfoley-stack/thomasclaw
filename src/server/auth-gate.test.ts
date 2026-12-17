import { describe, expect, it } from "vitest";
import {
  decideAccountLink,
  decideSignIn,
  decideSignUp,
  domainsLabel,
  emailDomain,
  gateMessage,
  googleEmailVerified,
  isDomainLockActive,
  isEmailAllowed,
  isPasswordAuthPath,
  isSignInGateActive,
  parseCsvList,
  sessionHookResult,
  type EmailGate,
} from "./auth-gate";

const NO_GATE: EmailGate = { domains: [], emails: [] };
const CORP: EmailGate = {
  domains: parseCsvList("hydradb.com"),
  emails: parseCsvList("Friend@Partner.test"),
};

// Mirrors how auth.ts derives the flags from env values.
function flags(e: {
  ALLOWED_EMAIL_DOMAINS?: string;
  ALLOWED_EMAILS?: string;
  AUTH_DOMAIN_LOCK?: string;
}) {
  const gate: EmailGate = {
    domains: parseCsvList(e.ALLOWED_EMAIL_DOMAINS),
    emails: parseCsvList(e.ALLOWED_EMAILS),
  };
  return {
    gate,
    gateActive: isSignInGateActive(gate),
    lock: isDomainLockActive({ flag: e.AUTH_DOMAIN_LOCK, gate }),
  };
}

const signUpBase = {
  email: "new@outside.test",
  emailVerified: false,
  path: "/sign-up/email",
  inviteCodeValid: false,
  signupRestricted: false,
  ssoOnly: false,
  lock: false,
  gate: NO_GATE,
};

const signInBase = {
  email: "user@outside.test",
  emailVerified: false,
  path: "/sign-in/username",
  ssoOnly: false,
  gateActive: false,
  lock: false,
  gate: NO_GATE,
};

describe("list helpers", () => {
  it("parseCsvList trims, lower-cases, dedupes and drops empties", () => {
    expect(parseCsvList(undefined)).toEqual([]);
    expect(parseCsvList("")).toEqual([]);
    expect(parseCsvList(" A.test, a.test,, b.TEST ")).toEqual([
      "a.test",
      "b.test",
    ]);
  });

  it("emailDomain", () => {
    expect(emailDomain("Sam@HydraDB.com")).toBe("hydradb.com");
    expect(emailDomain("no-at-sign")).toBeNull();
    expect(emailDomain("@hydradb.com")).toBeNull();
    expect(emailDomain("sam@")).toBeNull();
    expect(emailDomain("a@b@hydradb.com")).toBe("hydradb.com");
  });

  it("isEmailAllowed matches exact emails or domains, case-insensitively", () => {
    expect(isEmailAllowed("SAM@HYDRADB.COM", CORP)).toBe(true);
    expect(isEmailAllowed("friend@partner.test", CORP)).toBe(true);
    expect(isEmailAllowed("other@partner.test", CORP)).toBe(false);
    expect(isEmailAllowed("sam@sub.hydradb.com", CORP)).toBe(false);
    expect(isEmailAllowed("sam@evilhydradb.com", CORP)).toBe(false);
    expect(isEmailAllowed("", CORP)).toBe(false);
  });

  it("isSignInGateActive needs at least one domain", () => {
    expect(isSignInGateActive(NO_GATE)).toBe(false);
    expect(isSignInGateActive({ domains: [], emails: ["a@b.test"] })).toBe(
      false,
    );
    expect(isSignInGateActive(CORP)).toBe(true);
  });

  it("isDomainLockActive: AUTH_DOMAIN_LOCK=true with no domains is inactive", () => {
    expect(isDomainLockActive({ flag: "true", gate: NO_GATE })).toBe(false);
    expect(isDomainLockActive({ flag: "true", gate: CORP })).toBe(true);
    expect(isDomainLockActive({ flag: "false", gate: CORP })).toBe(false);
    expect(isDomainLockActive({ flag: undefined, gate: CORP })).toBe(false);
  });

  it("isPasswordAuthPath", () => {
    expect(isPasswordAuthPath("/sign-in/email")).toBe(true);
    expect(isPasswordAuthPath("/sign-in/username")).toBe(true);
    expect(isPasswordAuthPath("/sign-up/email")).toBe(true);
    expect(isPasswordAuthPath("/callback/:id")).toBe(false);
    expect(isPasswordAuthPath(null)).toBe(false);
    expect(isPasswordAuthPath(undefined)).toBe(false);
  });

  it("domainsLabel", () => {
    expect(domainsLabel(NO_GATE)).toBe("");
    expect(domainsLabel({ domains: ["a.test", "b.test"], emails: [] })).toBe(
      "@a.test, @b.test",
    );
  });
});

describe("compatibility: everything unset", () => {
  const f = flags({});

  it("an off-domain user signs up and signs in", () => {
    expect(f).toEqual({ gate: NO_GATE, gateActive: false, lock: false });
    expect(decideSignUp({ ...signUpBase, gate: f.gate })).toEqual({
      allowed: true,
    });
    for (const path of [
      "/sign-in/username",
      "/sign-in/email",
      "/callback/:id",
    ]) {
      expect(
        decideSignIn({
          ...signInBase,
          path,
          gateActive: f.gateActive,
          lock: f.lock,
          gate: f.gate,
        }),
      ).toEqual({ allowed: true });
    }
  });

  // Its real owner would later be let into the account a stranger made.
  it("Google or Vercel makes no account for an address it hasn't confirmed", () => {
    const sso = { ...signUpBase, path: "/callback/:id", gate: f.gate };
    expect(decideSignUp(sso)).toEqual({
      allowed: false,
      code: "unverified_email",
    });
    expect(decideSignUp({ ...sso, emailVerified: true })).toEqual({
      allowed: true,
    });
  });

  it("an unverified password account still can't be taken over by linking", () => {
    expect(
      decideAccountLink({
        providerId: "google",
        userHasCredentialAccount: true,
        userEmailVerified: false,
      }),
    ).toEqual({ allowed: false, code: "link_blocked" });
  });
});

describe("legacy SIGNUP_RESTRICTED without domains", () => {
  const f = flags({ ALLOWED_EMAILS: "friend@partner.test" });

  it("the invite code still bypasses the sign-up gate", () => {
    expect(
      decideSignUp({
        ...signUpBase,
        signupRestricted: true,
        inviteCodeValid: true,
        gate: f.gate,
      }),
    ).toEqual({ allowed: true });
  });

  it("an allowed email signs up without a code; others are restricted", () => {
    expect(
      decideSignUp({
        ...signUpBase,
        email: "friend@partner.test",
        signupRestricted: true,
        gate: f.gate,
      }),
    ).toEqual({ allowed: true });
    expect(
      decideSignUp({ ...signUpBase, signupRestricted: true, gate: f.gate }),
    ).toEqual({ allowed: false, code: "signup_restricted" });
  });

  it("sign-in is unchecked", () => {
    expect(f.gateActive).toBe(false);
    expect(
      decideSignIn({
        ...signInBase,
        gateActive: f.gateActive,
        lock: f.lock,
        gate: f.gate,
      }),
    ).toEqual({ allowed: true });
  });
});

describe("ALLOWED_EMAIL_DOMAINS=hydradb.com (sign-in gate, override 7)", () => {
  const f = flags({
    ALLOWED_EMAIL_DOMAINS: "hydradb.com",
    ALLOWED_EMAILS: "Friend@Partner.test",
  });
  const on = { gateActive: f.gateActive, lock: f.lock, gate: f.gate };

  it("denies off-domain password and Google sign-in", () => {
    expect(f.gateActive).toBe(true);
    expect(f.lock).toBe(false);
    for (const path of [
      "/sign-in/username",
      "/sign-in/email",
      "/callback/:id",
    ]) {
      expect(decideSignIn({ ...signInBase, ...on, path })).toEqual({
        allowed: false,
        code: "domain_not_allowed",
      });
    }
  });

  it("denies a session for a user whose email could not be loaded", () => {
    expect(decideSignIn({ ...signInBase, ...on, email: null })).toEqual({
      allowed: false,
      code: "domain_not_allowed",
    });
  });

  it("allows the domain case-insensitively and the ALLOWED_EMAILS exception", () => {
    expect(
      decideSignIn({ ...signInBase, ...on, email: "Sam@HydraDB.COM" }),
    ).toEqual({ allowed: true });
    expect(
      decideSignIn({ ...signInBase, ...on, email: "FRIEND@partner.test" }),
    ).toEqual({ allowed: true });
  });

  it("does not require verification without the lock", () => {
    expect(
      decideSignIn({
        ...signInBase,
        ...on,
        email: "sam@hydradb.com",
        emailVerified: false,
      }),
    ).toEqual({ allowed: true });
  });

  it("refuses to create an off-domain account that could never sign in", () => {
    expect(decideSignUp({ ...signUpBase, gate: f.gate })).toEqual({
      allowed: false,
      code: "domain_not_allowed",
    });
    expect(
      decideSignUp({
        ...signUpBase,
        gate: f.gate,
        signupRestricted: true,
        inviteCodeValid: true,
      }),
    ).toEqual({ allowed: false, code: "domain_not_allowed" });
    expect(
      decideSignUp({ ...signUpBase, gate: f.gate, email: "new@hydradb.com" }),
    ).toEqual({ allowed: true });
  });
});

describe("AUTH_SSO_ONLY", () => {
  it("rejects password sign-in and sign-up, allows OAuth", () => {
    expect(
      decideSignIn({ ...signInBase, ssoOnly: true, path: "/sign-in/email" }),
    ).toEqual({ allowed: false, code: "sso_only" });
    expect(
      decideSignIn({ ...signInBase, ssoOnly: true, path: "/callback/:id" }),
    ).toEqual({ allowed: true });
    expect(decideSignUp({ ...signUpBase, ssoOnly: true })).toEqual({
      allowed: false,
      code: "sso_only",
    });
    expect(
      decideSignUp({
        ...signUpBase,
        ssoOnly: true,
        path: "/callback/:id",
        emailVerified: true,
      }),
    ).toEqual({ allowed: true });
  });
});

describe("AUTH_DOMAIN_LOCK=true", () => {
  const f = flags({
    ALLOWED_EMAIL_DOMAINS: "hydradb.com",
    ALLOWED_EMAILS: "friend@partner.test",
    AUTH_DOMAIN_LOCK: "true",
  });
  const on = { gateActive: f.gateActive, lock: f.lock, gate: f.gate };

  it("is active", () => {
    expect(f.lock).toBe(true);
  });

  it("rejects /sign-up/email for every email, invite code included", () => {
    for (const email of ["sam@hydradb.com", "x@outside.test"]) {
      expect(
        decideSignUp({
          ...signUpBase,
          email,
          emailVerified: true,
          inviteCodeValid: true,
          signupRestricted: true,
          lock: f.lock,
          gate: f.gate,
        }),
      ).toEqual({ allowed: false, code: "sso_only" });
    }
  });

  it("SSO sign-up needs an allowed and provider-verified email", () => {
    const sso = {
      ...signUpBase,
      path: "/callback/:id",
      lock: f.lock,
      gate: f.gate,
    };
    expect(
      decideSignUp({ ...sso, email: "sam@hydradb.com", emailVerified: true }),
    ).toEqual({ allowed: true });
    expect(
      decideSignUp({ ...sso, email: "sam@hydradb.com", emailVerified: false }),
    ).toEqual({ allowed: false, code: "unverified_email" });
    expect(
      decideSignUp({
        ...sso,
        email: "x@outside.test",
        emailVerified: true,
        inviteCodeValid: true,
      }),
    ).toEqual({ allowed: false, code: "domain_not_allowed" });
  });

  it("denies an unverified password sign-in on an allowed domain", () => {
    expect(
      decideSignIn({
        ...signInBase,
        ...on,
        email: "sam@hydradb.com",
        emailVerified: false,
      }),
    ).toEqual({ allowed: false, code: "unverified_email" });
    expect(
      decideSignIn({
        ...signInBase,
        ...on,
        email: "sam@hydradb.com",
        emailVerified: true,
      }),
    ).toEqual({ allowed: true });
  });

  it("an off-domain user is denied before the verification check", () => {
    expect(
      decideSignIn({
        ...signInBase,
        ...on,
        email: "x@outside.test",
        emailVerified: false,
      }),
    ).toEqual({ allowed: false, code: "domain_not_allowed" });
  });

  it("blocks linking SSO onto an unverified password account", () => {
    expect(
      decideAccountLink({
        providerId: "google",
        userHasCredentialAccount: true,
        userEmailVerified: false,
      }),
    ).toEqual({ allowed: false, code: "link_blocked" });
    expect(
      decideAccountLink({
        providerId: "google",
        userHasCredentialAccount: true,
        userEmailVerified: true,
      }),
    ).toEqual({ allowed: true });
    expect(
      decideAccountLink({
        providerId: "vercel",
        userHasCredentialAccount: false,
        userEmailVerified: false,
      }),
    ).toEqual({ allowed: true });
    expect(
      decideAccountLink({
        providerId: "credential",
        userHasCredentialAccount: true,
        userEmailVerified: false,
      }),
    ).toEqual({ allowed: true });
  });

  it("lets somebody signed in to the account connect one themselves", () => {
    expect(
      decideAccountLink({
        providerId: "google",
        userHasCredentialAccount: true,
        userEmailVerified: false,
        connectedByUser: true,
      }),
    ).toEqual({ allowed: true });
  });
});

describe("googleEmailVerified", () => {
  it("lock off: Google's claim", () => {
    expect(
      googleEmailVerified({
        emailVerifiedClaim: true,
        hd: undefined,
        email: "me@gmail.test",
        lock: false,
        gate: CORP,
      }),
    ).toBe(true);
    expect(
      googleEmailVerified({
        emailVerifiedClaim: undefined,
        hd: "hydradb.com",
        email: "me@hydradb.com",
        lock: false,
        gate: CORP,
      }),
    ).toBe(false);
  });

  it("lock on: a matching Workspace hd is verified", () => {
    expect(
      googleEmailVerified({
        emailVerifiedClaim: true,
        hd: "HydraDB.com",
        email: "sam@hydradb.com",
        lock: true,
        gate: CORP,
      }),
    ).toBe(true);
  });

  it("lock on: a consumer account on an allowed address is not verified", () => {
    expect(
      googleEmailVerified({
        emailVerifiedClaim: true,
        hd: undefined,
        email: "sam@hydradb.com",
        lock: true,
        gate: CORP,
      }),
    ).toBe(false);
    expect(
      googleEmailVerified({
        emailVerifiedClaim: true,
        hd: "other.test",
        email: "sam@hydradb.com",
        lock: true,
        gate: CORP,
      }),
    ).toBe(false);
  });

  it("lock on: an explicit ALLOWED_EMAILS address with a verified claim", () => {
    expect(
      googleEmailVerified({
        emailVerifiedClaim: true,
        hd: undefined,
        email: "friend@partner.test",
        lock: true,
        gate: CORP,
      }),
    ).toBe(true);
    expect(
      googleEmailVerified({
        emailVerifiedClaim: false,
        hd: "hydradb.com",
        email: "sam@hydradb.com",
        lock: true,
        gate: CORP,
      }),
    ).toBe(false);
  });
});

describe("sessionHookResult and gateMessage", () => {
  const labels = {
    domainsLabel: "@hydradb.com",
    restrictionMessage: "Sign-up is restricted.",
  };

  it("allow passes through", () => {
    expect(
      sessionHookResult({ allowed: true }, "/sign-in/email", labels),
    ).toEqual({
      kind: "allow",
    });
  });

  it("password denials throw with a message; OAuth denials are silent", () => {
    expect(
      sessionHookResult(
        { allowed: false, code: "domain_not_allowed" },
        "/sign-in/username",
        labels,
      ),
    ).toEqual({
      kind: "throw",
      message: "Sign-in is limited to @hydradb.com accounts.",
    });
    expect(
      sessionHookResult(
        { allowed: false, code: "domain_not_allowed" },
        "/callback/:id",
        labels,
      ),
    ).toEqual({ kind: "deny_silently" });
    expect(
      sessionHookResult(
        { allowed: false, code: "unverified_email" },
        null,
        labels,
      ),
    ).toEqual({ kind: "deny_silently" });
  });

  it("every code has a message", () => {
    expect(gateMessage("sso_only", labels)).toBe(
      "Password sign-in is disabled. Use Google or Vercel.",
    );
    expect(gateMessage("sso_only", { ...labels, ssoLabel: "Google" })).toBe(
      "Password sign-in is disabled. Use Google.",
    );
    expect(gateMessage("unverified_email", labels)).toBe(
      "Verify your email by signing in with Google first.",
    );
    expect(gateMessage("signup_restricted", labels)).toBe(
      "Sign-up is restricted.",
    );
    expect(gateMessage("link_blocked", labels)).toMatch(
      /already has a password account.* connect .* in Settings/,
    );
    expect(
      gateMessage("domain_not_allowed", {
        domainsLabel: "",
        restrictionMessage: "",
      }),
    ).toBe("Sign-in is restricted on this instance.");
  });
});
