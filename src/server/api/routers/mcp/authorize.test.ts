import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findClient: vi.fn(),
  findInstance: vi.fn(),
  createConsent: vi.fn(),
  createVerification: vi.fn(),
  gate: vi.fn(),
  recordActivity: vi.fn(),
}));
vi.mock("~/env", () => ({ env: { NEXT_PUBLIC_APP_URL: "https://app.example.com" } }));
vi.mock("~/server/auth", () => ({
  auth: {
    api: { getSession: vi.fn() },
    $context: Promise.resolve({
      internalAdapter: { createVerificationValue: mocks.createVerification },
    }),
  },
  userPassesSignInGate: mocks.gate,
}));
vi.mock("~/server/clients/db", () => ({
  db: {
    oauthApplication: { findUnique: mocks.findClient },
    composioClawInstance: { findUnique: mocks.findInstance },
    oauthConsent: { create: mocks.createConsent },
  },
}));
vi.mock("~/server/api/routers/trustclaw/activity-memory", () => ({
  recordActivity: mocks.recordActivity,
}));

import { createCallerFactory, type createTRPCContext } from "~/server/api/trpc";
import { mcpRouter } from "./index";

const createCaller = createCallerFactory(mcpRouter);
const CALLBACK = "https://claude.ai/api/mcp/auth_callback";
const CHALLENGE = createHash("sha256").update("v".repeat(64)).digest("base64url");

function context(
  signedIn = true,
): Awaited<ReturnType<typeof createTRPCContext>> {
  const date = new Date("2026-11-05T12:00:00Z");
  return {
    headers: new Headers({ host: "app.example.com", "x-forwarded-proto": "https" }),
    session: signedIn
      ? {
          session: {
            id: "session_a",
            userId: "user_a",
            token: "synthetic-token",
            expiresAt: date,
            createdAt: date,
            updatedAt: date,
          },
          user: {
            id: "user_a",
            name: "A",
            email: "a@hydradb.com",
            emailVerified: true,
            createdAt: date,
            updatedAt: date,
            username: null,
            displayUsername: null,
          },
        }
      : null,
  };
}

const request = {
  response_type: "code",
  client_id: "client_1",
  redirect_uri: CALLBACK,
  code_challenge: CHALLENGE,
  code_challenge_method: "S256",
  state: "st_1",
  scope: "openid offline_access",
  resource: "https://app.example.com/api/mcp",
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.findClient.mockResolvedValue({
    name: "Claude",
    redirectUrls: CALLBACK,
    disabled: false,
  });
  mocks.findInstance.mockResolvedValue({ id: "inst_a" });
  mocks.gate.mockReturnValue(true);
  mocks.createVerification.mockResolvedValue({ id: "ver_1" });
  mocks.createConsent.mockResolvedValue({ id: "consent_1" });
});

describe("mcp.authorize", () => {
  it("requires a signed-in user", async () => {
    await expect(
      createCaller(context(false)).authorize({ ...request, decision: "approve" }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("never redirects to a callback the client didn't register", async () => {
    mocks.findClient.mockResolvedValueOnce(null);
    await expect(
      createCaller(context()).authorize({ ...request, decision: "approve" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      createCaller(context()).authorize({
        ...request,
        redirect_uri: "https://evil.example.com/cb",
        decision: "approve",
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.createVerification).not.toHaveBeenCalled();
  });

  it("returns protocol errors to a registered callback", async () => {
    const noPkce = await createCaller(context()).authorize({
      ...request,
      code_challenge: undefined,
      decision: "approve",
    });
    expect(new URL(noPkce.redirectTo).searchParams.get("error")).toBe("invalid_request");
    const otherResource = await createCaller(context()).authorize({
      ...request,
      resource: "https://other.example.com/api/mcp",
      decision: "approve",
    });
    expect(new URL(otherResource.redirectTo).searchParams.get("error")).toBe("invalid_target");
    expect(mocks.createVerification).not.toHaveBeenCalled();
  });

  it("sends a denial back as access_denied with the client's state", async () => {
    const { redirectTo } = await createCaller(context()).authorize({
      ...request,
      decision: "deny",
    });
    const url = new URL(redirectTo);
    expect(url.origin + url.pathname).toBe(CALLBACK);
    expect(url.searchParams.get("error")).toBe("access_denied");
    expect(url.searchParams.get("state")).toBe("st_1");
    expect(mocks.createVerification).not.toHaveBeenCalled();
  });

  it("refuses a user the sign-in gate refuses", async () => {
    mocks.gate.mockReturnValue(false);
    await expect(
      createCaller(context()).authorize({ ...request, decision: "approve" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.createVerification).not.toHaveBeenCalled();
  });

  it("issues a code for the signed-in user only on approval", async () => {
    const { redirectTo } = await createCaller(context()).authorize({
      ...request,
      decision: "approve",
    });
    const url = new URL(redirectTo);
    expect(url.origin + url.pathname).toBe(CALLBACK);
    expect(url.searchParams.get("state")).toBe("st_1");
    const code = url.searchParams.get("code");
    expect(code).toBeTruthy();

    expect(mocks.createVerification).toHaveBeenCalledTimes(1);
    const [stored] = mocks.createVerification.mock.calls[0] as [
      { identifier: string; value: string; expiresAt: Date },
    ];
    expect(stored.identifier).toBe(code);
    expect(JSON.parse(stored.value)).toMatchObject({
      clientId: "client_1",
      redirectURI: CALLBACK,
      userId: "user_a",
      codeChallenge: CHALLENGE,
      codeChallengeMethod: "S256",
      requireConsent: false,
      scope: ["openid", "offline_access"],
    });
    expect(mocks.createConsent.mock.calls[0]?.[0]).toMatchObject({
      data: { clientId: "client_1", userId: "user_a", consentGiven: true },
    });
    expect(mocks.recordActivity).toHaveBeenCalledWith(
      "inst_a",
      expect.objectContaining({ kind: "integration" }),
    );
  });
});
