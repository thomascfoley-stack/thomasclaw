import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findToken: vi.fn(),
  gate: vi.fn(),
}));
vi.mock("~/server/clients/db", () => ({
  db: { oauthAccessToken: { findUnique: mocks.findToken } },
}));
vi.mock("~/server/auth", () => ({ userPassesSignInGate: mocks.gate }));
vi.mock("~/env", () => ({ env: {} }));

import { bearerToken, resolveMcpPrincipal } from "./principal";

const NOW = new Date("2026-11-05T12:00:00Z");

function tokenRow(overrides: {
  expiresAt?: Date;
  disabled?: boolean;
  email?: string;
  instances?: { id: string }[];
  user?: null;
}) {
  return {
    clientId: "client_1",
    accessTokenExpiresAt: overrides.expiresAt ?? new Date("2026-11-05T13:00:00Z"),
    client: { name: "Claude", disabled: overrides.disabled ?? false },
    user:
      overrides.user === null
        ? null
        : {
            id: "user_a",
            email: overrides.email ?? "a@hydradb.com",
            emailVerified: true,
            name: "A",
            instances: overrides.instances ?? [{ id: "inst_a" }],
          },
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.gate.mockReturnValue(true);
});

describe("bearerToken", () => {
  it("reads only a well-formed Bearer header", () => {
    expect(bearerToken("Bearer abcDEF123")).toBe("abcDEF123");
    expect(bearerToken("bearer abc")).toBe("abc");
    expect(bearerToken(null)).toBeNull();
    expect(bearerToken("Basic abc")).toBeNull();
    expect(bearerToken("Bearer a b")).toBeNull();
    expect(bearerToken("Bearer ")).toBeNull();
  });
});

describe("resolveMcpPrincipal", () => {
  it("asks for sign-in without a token and never touches the database", async () => {
    const result = await resolveMcpPrincipal(null, NOW);
    expect(result).toMatchObject({ ok: false, status: 401, error: null });
    expect(mocks.findToken).not.toHaveBeenCalled();
  });

  it("looks the token up by its exact value", async () => {
    mocks.findToken.mockResolvedValue(tokenRow({}));
    await resolveMcpPrincipal("Bearer tok_a", NOW);
    expect(mocks.findToken).toHaveBeenCalledWith(
      expect.objectContaining({ where: { accessToken: "tok_a" } }),
    );
  });

  it("refuses unknown, expired, disabled-client and orphaned tokens", async () => {
    for (const row of [
      null,
      tokenRow({ expiresAt: NOW }),
      tokenRow({ disabled: true }),
      tokenRow({ user: null }),
    ]) {
      mocks.findToken.mockResolvedValueOnce(row);
      const result = await resolveMcpPrincipal("Bearer tok", NOW);
      expect(result).toMatchObject({ ok: false, status: 401, error: "invalid_token" });
    }
  });

  it("refuses a user the sign-in gate would refuse", async () => {
    mocks.findToken.mockResolvedValue(tokenRow({ email: "x@gmail.com" }));
    mocks.gate.mockReturnValue(false);
    const result = await resolveMcpPrincipal("Bearer tok", NOW);
    expect(result).toMatchObject({ ok: false, status: 401, error: "invalid_token" });
    expect(mocks.gate).toHaveBeenCalledWith(
      expect.objectContaining({ email: "x@gmail.com", emailVerified: true }),
    );
  });

  it("asks a user without an instance to finish setup", async () => {
    mocks.findToken.mockResolvedValue(tokenRow({ instances: [] }));
    const result = await resolveMcpPrincipal("Bearer tok", NOW);
    expect(result).toMatchObject({ ok: false, status: 403 });
  });

  it("resolves the token's own user and instance", async () => {
    mocks.findToken.mockResolvedValue(tokenRow({}));
    const result = await resolveMcpPrincipal("Bearer tok", NOW);
    expect(result).toEqual({
      ok: true,
      principal: {
        userId: "user_a",
        email: "a@hydradb.com",
        emailVerified: true,
        name: "A",
        instanceId: "inst_a",
        clientId: "client_1",
        clientName: "Claude",
        isEmployee: true,
      },
    });
  });
});
