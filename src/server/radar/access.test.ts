import { beforeEach, describe, expect, it, vi } from "vitest";

const mockEnv = vi.hoisted(() => ({
  env: {
    NODE_ENV: "production" as "development" | "test" | "production",
    RADAR_ALLOWED_EMAIL_DOMAINS: undefined as string | undefined,
    RADAR_ALLOWED_EMAILS: undefined as string | undefined,
    ALLOWED_EMAIL_DOMAINS: undefined as string | undefined,
    ALLOWED_EMAILS: undefined as string | undefined,
    AUTH_DOMAIN_LOCK: undefined as "true" | "false" | undefined,
  },
}));
vi.mock("~/env", () => mockEnv);

import {
  decideRadarAccess,
  isRadarUser,
  radarAccessConfigFromEnv,
  radarAccessDecision,
  type RadarAccessConfig,
} from "./access";

function lockOn() {
  mockEnv.env.ALLOWED_EMAIL_DOMAINS = "example-corp.test";
  mockEnv.env.AUTH_DOMAIN_LOCK = "true";
}

beforeEach(() => {
  mockEnv.env.NODE_ENV = "production";
  mockEnv.env.RADAR_ALLOWED_EMAIL_DOMAINS = undefined;
  mockEnv.env.RADAR_ALLOWED_EMAILS = undefined;
  mockEnv.env.ALLOWED_EMAIL_DOMAINS = undefined;
  mockEnv.env.ALLOWED_EMAILS = undefined;
  mockEnv.env.AUTH_DOMAIN_LOCK = undefined;
});

describe("radarAccessConfigFromEnv", () => {
  it("defaults the domain list to hydradb.com", () => {
    const cfg = radarAccessConfigFromEnv();
    expect(cfg.domains).toEqual(["hydradb.com"]);
    expect(cfg.emails).toEqual([]);
  });

  it("parses the env lists (trim, lower-case, dedupe)", () => {
    mockEnv.env.RADAR_ALLOWED_EMAIL_DOMAINS =
      " Acme.test, acme.test ,other.test";
    mockEnv.env.RADAR_ALLOWED_EMAILS = "Pat@Partner.test, ";
    const cfg = radarAccessConfigFromEnv();
    expect(cfg.domains).toEqual(["acme.test", "other.test"]);
    expect(cfg.emails).toEqual(["pat@partner.test"]);
  });

  it("requires verification outside development and the lock in production", () => {
    expect(radarAccessConfigFromEnv()).toMatchObject({
      requireVerified: true,
      requireAuthLock: true,
      authLockOn: false,
    });
    mockEnv.env.NODE_ENV = "test";
    expect(radarAccessConfigFromEnv()).toMatchObject({
      requireVerified: true,
      requireAuthLock: false,
    });
    mockEnv.env.NODE_ENV = "development";
    expect(radarAccessConfigFromEnv()).toMatchObject({
      requireVerified: false,
      requireAuthLock: false,
    });
  });

  it("authLockOn needs AUTH_DOMAIN_LOCK=true AND an allowed domain", () => {
    mockEnv.env.AUTH_DOMAIN_LOCK = "true";
    expect(radarAccessConfigFromEnv().authLockOn).toBe(false);
    mockEnv.env.ALLOWED_EMAIL_DOMAINS = "hydradb.com";
    expect(radarAccessConfigFromEnv().authLockOn).toBe(true);
    mockEnv.env.AUTH_DOMAIN_LOCK = "false";
    expect(radarAccessConfigFromEnv().authLockOn).toBe(false);
  });
});

describe("radarAccessDecision (env-driven)", () => {
  it("allows a verified @hydradb.com user with the lock on", () => {
    lockOn();
    expect(
      radarAccessDecision({ email: "Sam@HydraDB.com", emailVerified: true }),
    ).toEqual({ allowed: true });
    expect(isRadarUser({ email: "sam@hydradb.com", emailVerified: true })).toBe(
      true,
    );
  });

  it("denies an unverified @hydradb.com user", () => {
    lockOn();
    expect(
      radarAccessDecision({ email: "sam@hydradb.com", emailVerified: false }),
    ).toEqual({ allowed: false, reason: "unverified" });
    expect(
      isRadarUser({ email: "sam@hydradb.com", emailVerified: false }),
    ).toBe(false);
  });

  it("allows an unverified domain user in development (local smoke test)", () => {
    mockEnv.env.NODE_ENV = "development";
    expect(
      radarAccessDecision({ email: "sam@hydradb.com", emailVerified: false }),
    ).toEqual({ allowed: true });
  });

  it("allows a verified RADAR_ALLOWED_EMAILS address on another domain", () => {
    lockOn();
    mockEnv.env.RADAR_ALLOWED_EMAILS = "guest@partner.test";
    expect(
      radarAccessDecision({ email: "Guest@Partner.test", emailVerified: true }),
    ).toEqual({ allowed: true });
  });

  it("denies an unverified RADAR_ALLOWED_EMAILS address", () => {
    lockOn();
    mockEnv.env.RADAR_ALLOWED_EMAILS = "guest@partner.test";
    expect(
      radarAccessDecision({
        email: "guest@partner.test",
        emailVerified: false,
      }),
    ).toEqual({ allowed: false, reason: "unverified" });
  });

  it("denies another domain even when verified", () => {
    lockOn();
    expect(
      radarAccessDecision({ email: "sam@other.test", emailVerified: true }),
    ).toEqual({ allowed: false, reason: "email_not_allowed" });
    // A look-alike suffix is not a domain match.
    expect(
      radarAccessDecision({
        email: "sam@evilhydradb.com",
        emailVerified: true,
      }),
    ).toEqual({ allowed: false, reason: "email_not_allowed" });
  });

  it("denies in production while the auth lock is off", () => {
    expect(
      radarAccessDecision({ email: "sam@hydradb.com", emailVerified: true }),
    ).toEqual({ allowed: false, reason: "auth_lock_off" });
  });

  it("does not require the lock outside production", () => {
    mockEnv.env.NODE_ENV = "test";
    expect(
      radarAccessDecision({ email: "sam@hydradb.com", emailVerified: true }),
    ).toEqual({ allowed: true });
  });

  it("denies a missing user", () => {
    expect(radarAccessDecision(null)).toEqual({
      allowed: false,
      reason: "no_user",
    });
    expect(radarAccessDecision(undefined)).toEqual({
      allowed: false,
      reason: "no_user",
    });
    expect(isRadarUser(null)).toBe(false);
  });

  it("uses a custom domain list instead of the default", () => {
    lockOn();
    mockEnv.env.RADAR_ALLOWED_EMAIL_DOMAINS = "acme.test";
    expect(
      radarAccessDecision({ email: "sam@hydradb.com", emailVerified: true }),
    ).toEqual({ allowed: false, reason: "email_not_allowed" });
    expect(
      radarAccessDecision({ email: "sam@acme.test", emailVerified: true }),
    ).toEqual({ allowed: true });
  });
});

describe("decideRadarAccess (pure)", () => {
  const cfg: RadarAccessConfig = {
    domains: ["hydradb.com"],
    emails: ["guest@partner.test"],
    requireVerified: true,
    requireAuthLock: true,
    authLockOn: true,
  };

  it("checks the list before verification before the lock", () => {
    expect(
      decideRadarAccess(
        { email: "x@other.test", emailVerified: false },
        { ...cfg, authLockOn: false },
      ),
    ).toEqual({ allowed: false, reason: "email_not_allowed" });
    expect(
      decideRadarAccess(
        { email: "x@hydradb.com", emailVerified: false },
        { ...cfg, authLockOn: false },
      ),
    ).toEqual({ allowed: false, reason: "unverified" });
    expect(
      decideRadarAccess(
        { email: "x@hydradb.com", emailVerified: true },
        { ...cfg, authLockOn: false },
      ),
    ).toEqual({ allowed: false, reason: "auth_lock_off" });
  });

  it("treats an email without a domain as not allowed", () => {
    expect(
      decideRadarAccess({ email: "hydradb.com", emailVerified: true }, cfg),
    ).toEqual({ allowed: false, reason: "email_not_allowed" });
  });
});
