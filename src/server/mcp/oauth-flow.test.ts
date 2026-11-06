import { createHash, randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";

vi.mock("~/env", () => ({
  env: { MCP_OAUTH_REDIRECT_URIS: "https://allowed.example.com/callback" },
}));

import { issueAuthorizationCode } from "./authorization-code";
import { mcpOAuthAfterHook, mcpOAuthBeforeHook } from "./oauth-hooks";
import { mcpOAuthPlugin } from "./oauth-plugin";
import { mcpOAuthResponse } from "./oauth-response";

// The connector's OAuth server end to end, on a real Better Auth instance
// with the production plugin and hooks over an in-memory database: client
// registration, the closed endpoints, a code from issueAuthorizationCode
// redeemed at the real token endpoint (pins the code format), and refresh
// rotation.

const BASE = "http://localhost:3000";
const CLAUDE_CALLBACK = "https://claude.ai/api/mcp/auth_callback";

type Row = Record<string, string | number | boolean | Date | null | undefined>;
type Store = {
  user: Row[];
  session: Row[];
  account: Row[];
  verification: Row[];
  oauthApplication: Row[];
  oauthAccessToken: Row[];
  oauthConsent: Row[];
};

function newStore(): Store {
  return {
    user: [],
    session: [],
    account: [],
    verification: [],
    oauthApplication: [],
    oauthAccessToken: [],
    oauthConsent: [],
  };
}

function makeAuth(store: Store) {
  return betterAuth({
    baseURL: BASE,
    secret: "synthetic-secret-synthetic-secret-0123456789",
    database: memoryAdapter(store),
    emailAndPassword: { enabled: true },
    plugins: [mcpOAuthPlugin()],
    hooks: { before: mcpOAuthBeforeHook, after: mcpOAuthAfterHook },
    rateLimit: { enabled: false },
    logger: { disabled: true },
  });
}

type Auth = ReturnType<typeof makeAuth>;

function json(body: Record<string, string | string[]>): RequestInit {
  return {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

function form(body: Record<string, string>): RequestInit {
  return {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body).toString(),
  };
}

// As the /api/auth route serves it (mcpOAuthResponse wraps every POST).
async function call(auth: Auth, path: string, init?: RequestInit) {
  const request = new Request(`${BASE}/api/auth${path}`, init);
  return mcpOAuthResponse(request, await auth.handler(request.clone()));
}

async function register(auth: Auth, redirectUris: string[]) {
  return call(
    auth,
    "/mcp/register",
    json({
      redirect_uris: redirectUris,
      token_endpoint_auth_method: "none",
      client_name: "Claude",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    }),
  );
}

function pkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(48).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

async function clientId(auth: Auth): Promise<string> {
  const res = await register(auth, [CLAUDE_CALLBACK]);
  expect(res.status).toBe(201);
  const body = (await res.json()) as { client_id: string };
  return body.client_id;
}

async function userId(auth: Auth, email: string): Promise<string> {
  const ctx = await auth.$context;
  const user = await ctx.internalAdapter.createUser({
    email,
    name: email.split("@")[0] ?? "user",
    emailVerified: true,
  });
  return user.id;
}

async function codeFor(
  auth: Auth,
  params: { clientId: string; userId: string; challenge: string },
): Promise<string> {
  const ctx = await auth.$context;
  const redirect = await issueAuthorizationCode(ctx.internalAdapter, {
    clientId: params.clientId,
    redirectUri: CLAUDE_CALLBACK,
    scopes: ["openid", "offline_access"],
    userId: params.userId,
    authTime: new Date(),
    state: "state-123",
    codeChallenge: params.challenge,
  });
  const url = new URL(redirect);
  expect(url.origin + url.pathname).toBe(CLAUDE_CALLBACK);
  expect(url.searchParams.get("state")).toBe("state-123");
  const code = url.searchParams.get("code");
  expect(code).toBeTruthy();
  return code ?? "";
}

type TokenBody = {
  access_token?: string;
  refresh_token?: string;
  error?: string;
};

async function exchange(
  auth: Auth,
  params: { clientId: string; code: string; verifier: string },
): Promise<{ status: number; body: TokenBody }> {
  const res = await call(
    auth,
    "/mcp/token",
    form({
      grant_type: "authorization_code",
      code: params.code,
      redirect_uri: CLAUDE_CALLBACK,
      client_id: params.clientId,
      code_verifier: params.verifier,
    }),
  );
  return { status: res.status, body: (await res.json()) as TokenBody };
}

async function refresh(
  auth: Auth,
  params: { clientId: string; refreshToken: string },
): Promise<{ status: number; body: TokenBody }> {
  const res = await call(
    auth,
    "/mcp/token",
    form({
      grant_type: "refresh_token",
      refresh_token: params.refreshToken,
      client_id: params.clientId,
    }),
  );
  return { status: res.status, body: (await res.json()) as TokenBody };
}

let store: Store;
let auth: Auth;

beforeEach(() => {
  store = newStore();
  auth = makeAuth(store);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("client registration", () => {
  it("accepts Claude's callback, loopback addresses and owner-listed URIs", async () => {
    for (const uris of [
      [CLAUDE_CALLBACK],
      ["http://localhost:6274/oauth/callback"],
      ["http://127.0.0.1:33418/callback"],
      ["https://allowed.example.com/callback"],
    ]) {
      expect((await register(auth, uris)).status).toBe(201);
    }
  });

  it("refuses any other redirect URI, even next to an allowed one", async () => {
    for (const uris of [
      ["https://evil.example.com/callback"],
      [CLAUDE_CALLBACK, "https://evil.example.com/callback"],
      ["http://claude.ai/api/mcp/auth_callback"],
      [],
    ]) {
      const res = await register(auth, uris);
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ error: "invalid_redirect_uri" });
    }
    expect(store.oauthApplication).toHaveLength(0);
  });
});

describe("closed and redirected endpoints", () => {
  it("sends the plugin's authorize endpoint to the consent screen without issuing a code", async () => {
    const id = await clientId(auth);
    const res = await call(
      auth,
      `/mcp/authorize?client_id=${id}&response_type=code&redirect_uri=${encodeURIComponent(CLAUDE_CALLBACK)}&state=s1`,
    );
    expect(res.status).toBe(302);
    const location = new URL(res.headers.get("location") ?? "", BASE);
    expect(location.pathname).toBe("/oauth/authorize");
    expect(location.searchParams.get("client_id")).toBe(id);
    expect(location.searchParams.get("state")).toBe("s1");
    expect(store.verification).toHaveLength(0);
  });

  it("closes the plugin's consent and get-session endpoints", async () => {
    const consent = await call(
      auth,
      "/oauth2/consent",
      json({ consent_code: "x", accept: "true" }),
    );
    expect(consent.status).toBe(404);
    const session = await call(auth, "/mcp/get-session", {
      headers: { authorization: "Bearer anything" },
    });
    expect(session.status).toBe(404);
  });
});

describe("token endpoint", () => {
  it("redeems a consent-screen code once, for the user it was issued to", async () => {
    const id = await clientId(auth);
    const user = await userId(auth, "a@example.com");
    const { verifier, challenge } = pkce();
    const code = await codeFor(auth, { clientId: id, userId: user, challenge });

    const first = await exchange(auth, { clientId: id, code, verifier });
    expect(first.status).toBe(200);
    expect(first.body.access_token).toBeTruthy();
    expect(first.body.refresh_token).toBeTruthy();
    expect(store.oauthAccessToken).toHaveLength(1);
    expect(store.oauthAccessToken[0]).toMatchObject({
      userId: user,
      clientId: id,
      accessToken: first.body.access_token,
    });

    const replay = await exchange(auth, { clientId: id, code, verifier });
    expect(replay.status).toBe(400);
    expect(replay.body.error).toBe("invalid_grant");
  });

  it("refuses a code without the matching PKCE verifier", async () => {
    const id = await clientId(auth);
    const user = await userId(auth, "a@example.com");
    const { challenge } = pkce();
    const code = await codeFor(auth, { clientId: id, userId: user, challenge });
    const res = await exchange(auth, {
      clientId: id,
      code,
      verifier: pkce().verifier,
    });
    expect(res.status).not.toBe(200);
    expect(store.oauthAccessToken).toHaveLength(0);
  });

  it("rotates refresh tokens with a short grace and prunes expired rows", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-05T12:00:00Z"));
    const id = await clientId(auth);
    const user = await userId(auth, "a@example.com");
    const { verifier, challenge } = pkce();
    const code = await codeFor(auth, { clientId: id, userId: user, challenge });
    const issued = await exchange(auth, { clientId: id, code, verifier });
    const firstRefresh = issued.body.refresh_token ?? "";

    const rotated = await refresh(auth, { clientId: id, refreshToken: firstRefresh });
    expect(rotated.status).toBe(200);
    const secondRefresh = rotated.body.refresh_token ?? "";
    expect(secondRefresh).not.toBe(firstRefresh);
    const old = store.oauthAccessToken.find((r) => r.refreshToken === firstRefresh);
    expect(new Date(String(old?.refreshTokenExpiresAt)).getTime()).toBeLessThanOrEqual(
      Date.now() + 60_000,
    );

    vi.setSystemTime(new Date("2026-11-05T12:02:00Z"));
    const stale = await refresh(auth, { clientId: id, refreshToken: firstRefresh });
    expect(stale.status).toBe(400);
    expect(stale.body.error).toBe("invalid_grant");

    const next = await refresh(auth, { clientId: id, refreshToken: secondRefresh });
    expect(next.status).toBe(200);
    expect(
      store.oauthAccessToken.some((r) => r.refreshToken === firstRefresh),
    ).toBe(false);
  });

  it("refuses a refresh token presented by another client", async () => {
    const id = await clientId(auth);
    const other = await clientId(auth);
    const user = await userId(auth, "a@example.com");
    const { verifier, challenge } = pkce();
    const code = await codeFor(auth, { clientId: id, userId: user, challenge });
    const issued = await exchange(auth, { clientId: id, code, verifier });
    const res = await refresh(auth, {
      clientId: other,
      refreshToken: issued.body.refresh_token ?? "",
    });
    expect(res.status).not.toBe(200);
  });
});
