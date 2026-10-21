import { describe, expect, it } from "vitest";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { bearer, deviceAuthorization } from "better-auth/plugins";

// The native app's sign-in contract, run against Better Auth itself with the
// same plugin options as src/server/auth.ts: device code -> approve on the
// web -> poll for a token -> that token works as a bearer header.
const MOBILE_CLIENT_ID = "trustclaw-mobile";
const BASE = "http://localhost:3000";

function makeAuth(denyPath?: string) {
  const store: Record<string, Array<Record<string, unknown>>> = {
    user: [],
    session: [],
    account: [],
    verification: [],
    deviceCode: [],
  };
  return betterAuth({
    secret: "test-secret-test-secret-test-secret-0123",
    baseURL: BASE,
    database: memoryAdapter(store),
    emailAndPassword: { enabled: true },
    databaseHooks: {
      session: {
        create: {
          before: async (_session, ctx) =>
            denyPath && ctx?.path === denyPath ? false : undefined,
        },
      },
    },
    plugins: [
      deviceAuthorization({
        expiresIn: "10m",
        interval: "5s",
        verificationUri: "/device",
        validateClient: (clientId) => clientId === MOBILE_CLIENT_ID,
      }),
      bearer(),
    ],
  });
}

async function call(
  auth: ReturnType<typeof makeAuth>,
  path: string,
  init: {
    method?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {},
): Promise<Response> {
  return auth.handler(
    new Request(`${BASE}/api/auth${path}`, {
      method: init.method ?? "POST",
      headers: { "content-type": "application/json", ...init.headers },
      ...(init.body ? { body: JSON.stringify(init.body) } : {}),
    }),
  );
}

async function webSessionCookie(
  auth: ReturnType<typeof makeAuth>,
): Promise<string> {
  const res = await call(auth, "/sign-up/email", {
    body: {
      email: "owner@example.com",
      password: "a-long-password-1",
      name: "Owner",
    },
    headers: { origin: BASE },
  });
  const cookie = res.headers.get("set-cookie") ?? "";
  return cookie.split(";")[0] ?? "";
}

describe("native app sign-in (device flow + bearer)", () => {
  it("issues a bearer token only after the web user approves", async () => {
    const auth = makeAuth();
    const cookie = await webSessionCookie(auth);

    const codeRes = await call(auth, "/device/code", {
      body: { client_id: MOBILE_CLIENT_ID },
    });
    expect(codeRes.status).toBe(200);
    const code = (await codeRes.json()) as {
      device_code: string;
      user_code: string;
      interval: number;
    };
    expect(code.user_code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    expect(code.interval).toBe(5);

    const pending = await call(auth, "/device/token", {
      body: {
        grant_type: "urn:ietf:params:oauth:grant-type:device_code",
        device_code: code.device_code,
        client_id: MOBILE_CLIENT_ID,
      },
    });
    expect(pending.status).toBe(400);
    expect(((await pending.json()) as { error: string }).error).toBe(
      "authorization_pending",
    );

    const approve = await call(auth, "/device/approve", {
      body: { userCode: code.user_code },
      headers: { cookie, origin: BASE },
    });
    expect(approve.status).toBe(200);

    // The client must wait the polling interval before asking again.
    const deviceRows = (await auth.$context).adapter;
    await deviceRows.update({
      model: "deviceCode",
      where: [{ field: "deviceCode", value: code.device_code }],
      update: { lastPolledAt: new Date(Date.now() - 10_000) },
    });

    const tokenRes = await call(auth, "/device/token", {
      body: {
        grant_type: "urn:ietf:params:oauth:grant-type:device_code",
        device_code: code.device_code,
        client_id: MOBILE_CLIENT_ID,
      },
    });
    expect(tokenRes.status).toBe(200);
    const token = (await tokenRes.json()) as {
      access_token: string;
      token_type: string;
    };
    expect(token.token_type).toBe("Bearer");

    const session = await auth.api.getSession({
      headers: new Headers({ authorization: `Bearer ${token.access_token}` }),
    });
    expect(session?.user.email).toBe("owner@example.com");
  });

  it("refuses clients other than the app", async () => {
    const auth = makeAuth();
    const res = await call(auth, "/device/code", {
      body: { client_id: "someone-else" },
    });
    expect(res.status).toBe(400);
  });

  it("can't approve without a signed-in web session", async () => {
    const auth = makeAuth();
    const codeRes = await call(auth, "/device/code", {
      body: { client_id: MOBILE_CLIENT_ID },
    });
    const code = (await codeRes.json()) as { user_code: string };
    const res = await call(auth, "/device/approve", {
      body: { userCode: code.user_code },
    });
    expect(res.status).toBe(401);
  });

  it("an unknown bearer token is no session", async () => {
    const auth = makeAuth();
    const session = await auth.api.getSession({
      headers: new Headers({ authorization: "Bearer not-a-session-token" }),
    });
    expect(session).toBeNull();
  });

  it("the sign-in gate also governs device sessions", async () => {
    const auth = makeAuth("/device/token");
    const cookie = await webSessionCookie(auth);
    const code = (await (
      await call(auth, "/device/code", {
        body: { client_id: MOBILE_CLIENT_ID },
      })
    ).json()) as { device_code: string; user_code: string };
    await call(auth, "/device/approve", {
      body: { userCode: code.user_code },
      headers: { cookie, origin: BASE },
    });

    const res = await call(auth, "/device/token", {
      body: {
        grant_type: "urn:ietf:params:oauth:grant-type:device_code",
        device_code: code.device_code,
        client_id: MOBILE_CLIENT_ID,
      },
    });
    expect(res.status).toBe(500);
  });
});
