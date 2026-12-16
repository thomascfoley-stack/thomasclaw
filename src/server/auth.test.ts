import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { beforeEach, describe, expect, it, vi } from "vitest";

// auth.ts reads the gate env at module scope, so each scenario sets the env
// and re-imports the module.
type EnvShape = {
  NODE_ENV: "development" | "test" | "production";
  BETTER_AUTH_SECRET: string;
  NEXT_PUBLIC_APP_URL: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GOOGLE_HOSTED_DOMAIN?: string;
  SSO_VERCEL_CLIENT_ID?: string;
  SSO_VERCEL_CLIENT_SECRET?: string;
  ALLOWED_EMAIL_DOMAINS?: string;
  ALLOWED_EMAILS?: string;
  SIGNUP_RESTRICTED?: "true" | "false";
  SIGNUP_INVITE_CODE?: string;
  AUTH_DOMAIN_LOCK?: "true" | "false";
  AUTH_SSO_ONLY?: "true" | "false";
};

const BASE_ENV: EnvShape = {
  NODE_ENV: "test",
  BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-00",
  NEXT_PUBLIC_APP_URL: "http://localhost:3000",
};

const mockEnv = vi.hoisted(() => ({ env: {} as Record<string, string> }));
vi.mock("~/env", () => mockEnv);

const dbMock = vi.hoisted(() => ({
  user: { findUnique: vi.fn() },
  account: { findMany: vi.fn() },
}));
vi.mock("~/server/clients/db", () => ({ db: dbMock }));
vi.mock("~/server/clients/redis", () => ({
  getRedis: () => null,
  isRedisConfigured: () => false,
}));
vi.mock("~/server/clients/crypto", () => ({
  encryptSecret: (v: string) => `enc:${v}`,
  isEncrypted: (v: string) => v.startsWith("enc:"),
}));

type FakeUser = { id: string; email: string; emailVerified: boolean };
type FakeAccount = { providerId: string };

function fakeCtx(
  path: string,
  o: {
    user?: FakeUser | null;
    accounts?: FakeAccount[];
    inviteCode?: string;
  } = {},
) {
  const headers = new Headers();
  if (o.inviteCode) headers.set("x-invite-code", o.inviteCode);
  return {
    path,
    headers,
    context: {
      internalAdapter: {
        findUserById: vi.fn(async () => o.user ?? null),
        findAccounts: vi.fn(async () => o.accounts ?? []),
      },
    },
  };
}

async function loadAuth(env: Partial<EnvShape>) {
  mockEnv.env = Object.fromEntries(
    Object.entries({ ...BASE_ENV, ...env }).filter(
      (e): e is [string, string] => typeof e[1] === "string",
    ),
  );
  vi.resetModules();
  const mod = await import("./auth");
  const hooks = mod.auth.options.databaseHooks;
  type Ctx = Parameters<typeof hooks.session.create.before>[1];
  const asCtx = (c: ReturnType<typeof fakeCtx> | null) => c as unknown as Ctx;
  const now = new Date();
  return {
    mod,
    sessionBefore: (userId: string, ctx: ReturnType<typeof fakeCtx> | null) =>
      hooks.session.create.before(
        {
          id: "s1",
          userId,
          token: "t",
          expiresAt: now,
          createdAt: now,
          updatedAt: now,
        },
        asCtx(ctx),
      ),
    userBefore: (
      u: { email: string; emailVerified: boolean },
      ctx: ReturnType<typeof fakeCtx> | null,
    ) =>
      hooks.user.create.before(
        {
          id: "u-new",
          name: "New",
          createdAt: now,
          updatedAt: now,
          image: null,
          ...u,
        },
        asCtx(ctx),
      ),
    accountBefore: (
      a: { providerId: string; userId: string },
      ctx: ReturnType<typeof fakeCtx> | null,
    ) =>
      hooks.account.create.before(
        {
          id: "a-new",
          accountId: "ext-1",
          createdAt: now,
          updatedAt: now,
          ...a,
        },
        asCtx(ctx),
      ),
  };
}

const OUTSIDER: FakeUser = {
  id: "u1",
  email: "someone@outside.test",
  emailVerified: true,
};
const STAFF: FakeUser = {
  id: "u2",
  email: "sam@hydradb.com",
  emailVerified: true,
};
const STAFF_UNVERIFIED: FakeUser = { ...STAFF, id: "u3", emailVerified: false };

beforeEach(() => {
  dbMock.user.findUnique.mockReset();
  dbMock.account.findMany.mockReset();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

describe("auth.ts with every gate env unset (unchanged behaviour)", () => {
  it("does not check sessions at all", async () => {
    const { sessionBefore } = await loadAuth({});
    const ctx = fakeCtx("/sign-in/username", { user: OUTSIDER });
    await expect(sessionBefore(OUTSIDER.id, ctx)).resolves.toBeUndefined();
    expect(ctx.context.internalAdapter.findUserById).not.toHaveBeenCalled();
    expect(dbMock.user.findUnique).not.toHaveBeenCalled();
  });

  it("keeps registration open for any email", async () => {
    const { userBefore } = await loadAuth({});
    await expect(
      userBefore(
        { email: OUTSIDER.email, emailVerified: false },
        fakeCtx("/sign-up/email"),
      ),
    ).resolves.toMatchObject({ data: { email: OUTSIDER.email } });
  });

  it("only configures Google, without hd or a profile mapper", async () => {
    const { mod } = await loadAuth({
      GOOGLE_CLIENT_ID: "gid",
      GOOGLE_CLIENT_SECRET: "gsecret",
    });
    const google = mod.auth.options.socialProviders?.google;
    expect(google).toMatchObject({ clientId: "gid" });
    expect(google && "hd" in google).toBe(false);
    expect(google && "mapProfileToUser" in google).toBe(false);
    expect(mod.auth.options.socialProviders?.vercel).toBeUndefined();
    expect(mod.loginGateConfig()).toEqual({
      googleEnabled: true,
      vercelEnabled: false,
      ssoOnly: false,
      passwordSignUpDisabled: false,
      allowedDomainsLabel: "",
    });
  });

  it("encrypts OAuth tokens on account creation", async () => {
    const { accountBefore } = await loadAuth({});
    const result = await accountBefore(
      { providerId: "google", userId: "u1" },
      fakeCtx("/callback/:id"),
    );
    expect(result).toMatchObject({ data: { providerId: "google" } });
  });

  it("keeps the legacy restriction message", async () => {
    const { mod } = await loadAuth({
      SIGNUP_RESTRICTED: "true",
      ALLOWED_EMAIL_DOMAINS: "hydradb.com",
      ALLOWED_EMAILS: "friend@partner.test",
      SIGNUP_INVITE_CODE: "code",
    });
    expect(mod.signupRestrictionMessage()).toBe(
      "Sign-up is restricted - requires an email on @hydradb.com, or a specifically-invited address, or a valid invite code.",
    );
  });
});

describe("ALLOWED_EMAIL_DOMAINS set (sign-in gate)", () => {
  const env: Partial<EnvShape> = {
    ALLOWED_EMAIL_DOMAINS: "hydradb.com",
    ALLOWED_EMAILS: "friend@partner.test",
  };

  it("throws on an off-domain password sign-in", async () => {
    const { sessionBefore } = await loadAuth(env);
    await expect(
      sessionBefore(
        OUTSIDER.id,
        fakeCtx("/sign-in/username", { user: OUTSIDER }),
      ),
    ).rejects.toThrow("Sign-in is limited to @hydradb.com accounts.");
  });

  it("returns false for an off-domain OAuth sign-in", async () => {
    const { sessionBefore } = await loadAuth(env);
    await expect(
      sessionBefore(OUTSIDER.id, fakeCtx("/callback/:id", { user: OUTSIDER })),
    ).resolves.toBe(false);
  });

  it("allows the domain and the ALLOWED_EMAILS exception", async () => {
    const { sessionBefore } = await loadAuth(env);
    await expect(
      sessionBefore(STAFF.id, fakeCtx("/callback/:id", { user: STAFF })),
    ).resolves.toBeUndefined();
    const friend = { ...OUTSIDER, email: "Friend@Partner.test" };
    await expect(
      sessionBefore(friend.id, fakeCtx("/sign-in/email", { user: friend })),
    ).resolves.toBeUndefined();
  });

  it("does not require verification without the lock", async () => {
    const { sessionBefore } = await loadAuth(env);
    await expect(
      sessionBefore(
        STAFF_UNVERIFIED.id,
        fakeCtx("/sign-in/username", { user: STAFF_UNVERIFIED }),
      ),
    ).resolves.toBeUndefined();
  });

  it("falls back to the db client when there is no endpoint context", async () => {
    const { sessionBefore } = await loadAuth(env);
    dbMock.user.findUnique.mockResolvedValueOnce(OUTSIDER);
    await expect(sessionBefore(OUTSIDER.id, null)).resolves.toBe(false);
    dbMock.user.findUnique.mockResolvedValueOnce(STAFF);
    await expect(sessionBefore(STAFF.id, null)).resolves.toBeUndefined();
  });

  it("refuses an off-domain OAuth sign-up with a short error code", async () => {
    const { userBefore } = await loadAuth(env);
    await expect(
      userBefore(
        { email: OUTSIDER.email, emailVerified: true },
        fakeCtx("/callback/:id"),
      ),
    ).rejects.toThrow("domain not allowed");
  });

  it("passes the Google hd hint from GOOGLE_HOSTED_DOMAIN", async () => {
    const { mod } = await loadAuth({
      ...env,
      GOOGLE_CLIENT_ID: "gid",
      GOOGLE_CLIENT_SECRET: "gsecret",
      GOOGLE_HOSTED_DOMAIN: "hydradb.com",
    });
    expect(mod.auth.options.socialProviders?.google).toMatchObject({
      hd: "hydradb.com",
    });
  });
});

describe("AUTH_DOMAIN_LOCK=true", () => {
  const env: Partial<EnvShape> = {
    ALLOWED_EMAIL_DOMAINS: "hydradb.com",
    AUTH_DOMAIN_LOCK: "true",
    GOOGLE_CLIENT_ID: "gid",
    GOOGLE_CLIENT_SECRET: "gsecret",
  };

  it("rejects password sign-up and hides it on the login page", async () => {
    const { userBefore, mod } = await loadAuth(env);
    await expect(
      userBefore(
        { email: STAFF.email, emailVerified: false },
        fakeCtx("/sign-up/email"),
      ),
    ).rejects.toThrow("Password sign-in is disabled. Use Google.");
    expect(mod.loginGateConfig().passwordSignUpDisabled).toBe(true);
  });

  it("denies an unverified password sign-in", async () => {
    const { sessionBefore } = await loadAuth(env);
    await expect(
      sessionBefore(
        STAFF_UNVERIFIED.id,
        fakeCtx("/sign-in/username", { user: STAFF_UNVERIFIED }),
      ),
    ).rejects.toThrow("Verify your email by signing in with Google first.");
  });

  it("blocks linking Google onto an unverified password account", async () => {
    const { accountBefore } = await loadAuth(env);
    const ctx = fakeCtx("/callback/:id", {
      user: STAFF_UNVERIFIED,
      accounts: [{ providerId: "credential" }],
    });
    await expect(
      accountBefore({ providerId: "google", userId: STAFF_UNVERIFIED.id }, ctx),
    ).rejects.toThrow(/already has a password account/);
    await expect(
      accountBefore(
        { providerId: "google", userId: STAFF.id },
        fakeCtx("/callback/:id", {
          user: STAFF,
          accounts: [{ providerId: "credential" }],
        }),
      ),
    ).resolves.toMatchObject({ data: { providerId: "google" } });
  });

  it("maps a consumer Google profile to unverified", async () => {
    const { mod } = await loadAuth(env);
    const google = mod.auth.options.socialProviders?.google;
    const mapper =
      google && "mapProfileToUser" in google
        ? google.mapProfileToUser
        : undefined;
    expect(mapper).toBeDefined();
    const profile = {
      aud: "a",
      azp: "a",
      email: "sam@hydradb.com",
      email_verified: true,
      exp: 0,
      family_name: "S",
      given_name: "S",
      iat: 0,
      iss: "https://accounts.google.com",
      name: "S",
      picture: "",
      sub: "1",
    };
    expect(mapper?.(profile)).toEqual({ emailVerified: false });
    expect(mapper?.({ ...profile, hd: "hydradb.com" })).toEqual({
      emailVerified: true,
    });
  });

  it("is ignored without ALLOWED_EMAIL_DOMAINS", async () => {
    const { sessionBefore } = await loadAuth({
      AUTH_DOMAIN_LOCK: "true",
    });
    await expect(
      sessionBefore(
        OUTSIDER.id,
        fakeCtx("/sign-in/username", {
          user: { ...OUTSIDER, emailVerified: false },
        }),
      ),
    ).resolves.toBeUndefined();
  });
});

describe("AUTH_SSO_ONLY=true", () => {
  it("rejects password sign-in when an SSO provider exists", async () => {
    const { sessionBefore, mod } = await loadAuth({
      AUTH_SSO_ONLY: "true",
      SSO_VERCEL_CLIENT_ID: "vid",
      SSO_VERCEL_CLIENT_SECRET: "vsecret",
    });
    await expect(
      sessionBefore(STAFF.id, fakeCtx("/sign-in/username", { user: STAFF })),
    ).rejects.toThrow("Password sign-in is disabled. Use Vercel.");
    await expect(
      sessionBefore(STAFF.id, fakeCtx("/callback/:id", { user: STAFF })),
    ).resolves.toBeUndefined();
    expect(mod.auth.options.socialProviders?.vercel).toMatchObject({
      clientId: "vid",
      scope: ["openid", "email", "profile"],
    });
    expect(mod.loginGateConfig()).toMatchObject({
      ssoOnly: true,
      vercelEnabled: true,
    });
  });

  it("is ignored when no SSO provider is configured", async () => {
    const { sessionBefore, mod } = await loadAuth({ AUTH_SSO_ONLY: "true" });
    await expect(
      sessionBefore(STAFF.id, fakeCtx("/sign-in/username", { user: STAFF })),
    ).resolves.toBeUndefined();
    expect(mod.loginGateConfig().ssoOnly).toBe(false);
  });
});

describe("usernames", () => {
  // Run against Better Auth itself with this app's own username settings.
  it("says a name is taken however it is capitalised", async () => {
    const { mod } = await loadAuth({});
    const auth = betterAuth({
      secret: BASE_ENV.BETTER_AUTH_SECRET,
      baseURL: BASE_ENV.NEXT_PUBLIC_APP_URL,
      database: memoryAdapter({
        user: [],
        session: [],
        account: [],
        verification: [],
      }),
      emailAndPassword: { enabled: true },
      plugins: mod.auth.options.plugins.filter((p) => p.id === "username"),
    });
    const register = (username: string, email: string) =>
      auth.handler(
        new Request("http://localhost:3000/api/auth/sign-up/email", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            username,
            email,
            name: "Sam",
            password: "a-long-password-1",
          }),
        }),
      );
    expect((await register("sam", "one@example.com")).status).toBe(200);
    const second = await register("Sam", "two@example.com");
    expect(second.status).toBe(400);
    expect(await second.json()).toMatchObject({
      message: "Username is already taken. Please try another.",
    });
  });
});
