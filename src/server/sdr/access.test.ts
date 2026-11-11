import { describe, expect, it } from "vitest";
import { decideSdrAccess, type SdrAccessConfig } from "./access";

const base: SdrAccessConfig = {
  enabled: true,
  domains: [],
  emails: ["thomas@hydradb.com"],
  requireVerified: true,
  requireAuthLock: true,
  authLockOn: true,
};
const thomas = { email: "Thomas@HydraDB.com", emailVerified: true };

describe("decideSdrAccess", () => {
  it("lets a listed, verified operator in", () => {
    expect(decideSdrAccess(thomas, base)).toEqual({ allowed: true });
  });

  it("is closed while SDR_ENABLED is off, whoever asks", () => {
    expect(decideSdrAccess(thomas, { ...base, enabled: false })).toEqual({
      allowed: false,
      reason: "disabled",
    });
  });

  it("has no default domain: an employee not on the list is refused", () => {
    expect(
      decideSdrAccess({ email: "sam@hydradb.com", emailVerified: true }, base),
    ).toEqual({ allowed: false, reason: "email_not_allowed" });
    expect(
      decideSdrAccess(thomas, { ...base, emails: [], domains: [] }),
    ).toEqual({ allowed: false, reason: "email_not_allowed" });
  });

  it("accepts a listed domain", () => {
    expect(
      decideSdrAccess(
        { email: "sam@hydradb.com", emailVerified: true },
        { ...base, domains: ["hydradb.com"] },
      ),
    ).toEqual({ allowed: true });
  });

  it("refuses unverified emails and a production deployment without the auth lock", () => {
    expect(decideSdrAccess({ ...thomas, emailVerified: false }, base)).toEqual({
      allowed: false,
      reason: "unverified",
    });
    expect(decideSdrAccess(thomas, { ...base, authLockOn: false })).toEqual({
      allowed: false,
      reason: "auth_lock_off",
    });
    expect(decideSdrAccess(null, base)).toEqual({ allowed: false, reason: "no_user" });
  });
});
