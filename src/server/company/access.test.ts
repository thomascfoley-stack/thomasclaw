import { beforeEach, describe, expect, it, vi } from "vitest";

const mockEnv = vi.hoisted(() => ({
  env: {
    NODE_ENV: "production" as "development" | "test" | "production",
    RADAR_ALLOWED_EMAIL_DOMAINS: undefined as string | undefined,
    RADAR_ALLOWED_EMAILS: undefined as string | undefined,
    COMPANY_EMAIL_DOMAINS: undefined as string | undefined,
    COMPANY_ALLOWED_EMAILS: undefined as string | undefined,
    COMPANY_NAME: undefined as string | undefined,
    ALLOWED_EMAIL_DOMAINS: "hydradb.com" as string | undefined,
    ALLOWED_EMAILS: undefined as string | undefined,
    AUTH_DOMAIN_LOCK: "true" as "true" | "false" | undefined,
  },
}));
vi.mock("~/env", () => mockEnv);
vi.mock("~/server/clients/db", () => ({ db: {} }));

import { companyName, isCompanyMember } from "./access";

beforeEach(() => {
  mockEnv.env.NODE_ENV = "production";
  mockEnv.env.COMPANY_EMAIL_DOMAINS = undefined;
  mockEnv.env.COMPANY_ALLOWED_EMAILS = undefined;
  mockEnv.env.COMPANY_NAME = undefined;
  mockEnv.env.AUTH_DOMAIN_LOCK = "true";
});

describe("isCompanyMember", () => {
  it("defaults to verified hydradb.com accounts", () => {
    expect(
      isCompanyMember({ email: "Ana@HydraDB.com", emailVerified: true }),
    ).toBe(true);
    expect(
      isCompanyMember({ email: "ana@hydradb.com", emailVerified: false }),
    ).toBe(false);
    expect(
      isCompanyMember({ email: "ana@example.com", emailVerified: true }),
    ).toBe(false);
    expect(isCompanyMember(null)).toBe(false);
  });

  it("uses the company's own domain and email lists, not Radar's", () => {
    mockEnv.env.RADAR_ALLOWED_EMAILS = "radar-only@example.com";
    mockEnv.env.COMPANY_EMAIL_DOMAINS = "acme.test";
    mockEnv.env.COMPANY_ALLOWED_EMAILS = "contractor@example.com";
    expect(
      isCompanyMember({ email: "bo@acme.test", emailVerified: true }),
    ).toBe(true);
    expect(
      isCompanyMember({ email: "contractor@example.com", emailVerified: true }),
    ).toBe(true);
    expect(
      isCompanyMember({ email: "radar-only@example.com", emailVerified: true }),
    ).toBe(false);
    expect(
      isCompanyMember({ email: "ana@hydradb.com", emailVerified: true }),
    ).toBe(false);
  });

  it("needs the auth domain lock in production, like Radar", () => {
    mockEnv.env.AUTH_DOMAIN_LOCK = undefined;
    expect(
      isCompanyMember({ email: "ana@hydradb.com", emailVerified: true }),
    ).toBe(false);
  });
});

describe("companyName", () => {
  it("defaults to HydraDB", () => {
    expect(companyName()).toBe("HydraDB");
    mockEnv.env.COMPANY_NAME = "Acme";
    expect(companyName()).toBe("Acme");
  });
});
