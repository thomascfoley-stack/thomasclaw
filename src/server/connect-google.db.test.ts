// "Connect Google" in Settings, through Better Auth itself with this app's own
// settings, against a real Postgres (tests/db/postgres.ts). Google is a stand-in:
// its token address answers with whoever the code names. Also the way out of an
// empty account Google made (removeEmptyAccount).
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { startPostgres, type TestPostgres } from "../../tests/db/postgres";
import type * as Auth from "./auth";
import type * as Db from "./clients/db";

const SITE = "http://localhost:3000";
const SETTINGS = "/dashboard/settings?tab=account&connect=google";

let postgres: TestPostgres;
let auth: typeof Auth.auth;
let getSignInWays: typeof Auth.getSignInWays;
let db: typeof Db.db;
let callAs: Awaited<ReturnType<typeof callers>>;

// The two procedures of the first setup page, as whoever has these cookies.
async function callers() {
  const { createCallerFactory, createTRPCContext, router } =
    await import("~/server/api/trpc");
  const { getStatus } = await import("./api/routers/trustclaw/getStatus");
  const { removeEmptyAccount } =
    await import("./api/routers/trustclaw/removeEmptyAccount");
  const create = createCallerFactory(router({ getStatus, removeEmptyAccount }));
  return async (cookie: string) =>
    create(await createTRPCContext({ headers: new Headers({ cookie }) }));
}

beforeAll(async () => {
  postgres = await startPostgres();
  vi.stubEnv("DATABASE_URL", postgres.url);
  vi.stubEnv("NEXT_PUBLIC_APP_URL", SITE);
  vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-test-secret-test-secret-00");
  vi.stubEnv("GOOGLE_CLIENT_ID", "gid");
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "gsecret");
  vi.stubGlobal("fetch", standInGoogle);
  ({ auth, getSignInWays } = await import("./auth"));
  ({ db } = await import("./clients/db"));
  callAs = await callers();
}, 120_000);

afterEach(() => vi.useRealTimers());

afterAll(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await db.$disconnect();
  await postgres.close();
});

type GoogleUser = { sub: string; email: string; email_verified: boolean };

async function standInGoogle(input: string | URL, init?: RequestInit) {
  if (String(input) !== "https://oauth2.googleapis.com/token") {
    throw new Error(`unexpected request to ${String(input)}`);
  }
  const form = new URLSearchParams(await new Response(init?.body).text());
  const code = form.get("code") ?? "";
  const claims = Buffer.from(code, "base64url").toString();
  return Response.json({
    access_token: "google-access",
    token_type: "Bearer",
    expires_in: 3600,
    id_token: `e30.${Buffer.from(claims).toString("base64url")}.e30`,
  });
}

let made = 0;
function person() {
  made += 1;
  const email = `person${made}@example.com`;
  return {
    username: `person${made}`,
    email,
    google: { sub: `google-${made}`, email, email_verified: true },
  };
}
type Person = ReturnType<typeof person>;

class Browser {
  private cookies = new Map<string, string>();
  private readonly address = `10.0.0.${(made += 1)}`;

  private cookie = () =>
    [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");

  call = () => callAs(this.cookie());

  async ask(path: string, body?: object) {
    const response = await auth.handler(
      new Request(`${SITE}/api/auth${path}`, {
        method: body ? "POST" : "GET",
        headers: {
          origin: SITE,
          "content-type": "application/json",
          "x-forwarded-for": this.address,
          cookie: this.cookie(),
        },
        body: body && JSON.stringify(body),
      }),
    );
    for (const line of response.headers.getSetCookie()) {
      const [pair = "", ...attributes] = line.split("; ");
      const name = pair.slice(0, pair.indexOf("="));
      if (attributes.includes("Max-Age=0")) this.cookies.delete(name);
      else this.cookies.set(name, pair.slice(name.length + 1));
    }
    return response;
  }

  async register({ username, email }: Person) {
    const response = await this.ask("/sign-up/email", {
      username,
      email,
      name: username,
      password: "a-long-password-1",
    });
    expect(response.status).toBe(200);
  }

  signIn = ({ username }: Person) =>
    this.ask("/sign-in/username", { username, password: "a-long-password-1" });

  signOut = () => this.ask("/sign-out", {});

  // Both answer with the state Google is sent, and gives back.
  async pressConnect() {
    return this.go("/link-social", {
      callbackURL: SETTINGS,
      errorCallbackURL: SETTINGS,
    });
  }

  async pressContinueWithGoogle(extra: object = {}) {
    return this.go("/sign-in/social", {
      callbackURL: "/dashboard",
      errorCallbackURL: "/login",
      ...extra,
    });
  }

  private async go(path: string, body: object) {
    const response = await this.ask(path, { provider: "google", ...body });
    const { url } = (await response.json()) as { url: string };
    expect(url).toContain("https://accounts.google.com/");
    expect(url).toContain("prompt=select_account");
    return new URL(url).searchParams.get("state") ?? "";
  }

  // Back from Google as somebody; where this browser ends up.
  async comeBack(state: string, as: GoogleUser) {
    const code = Buffer.from(JSON.stringify(as)).toString("base64url");
    return this.land({ state, code });
  }

  async land(query: Record<string, string>) {
    const response = await this.ask(
      `/callback/google?${new URLSearchParams(query).toString()}`,
    );
    expect(response.status).toBe(302);
    return decodeURIComponent(response.headers.get("location") ?? "");
  }

  async signedInAs() {
    const response = await this.ask("/get-session");
    const session = (await response.json()) as { user: { email: string } };
    return session?.user.email ?? null;
  }
}

async function saved({ email }: Person) {
  const user = await db.user.findUniqueOrThrow({
    where: { email },
    include: { accounts: true },
  });
  return {
    id: user.id,
    verified: user.emailVerified,
    ways: user.accounts.map((a) => a.providerId).sort(),
  };
}

async function registered() {
  const who = person();
  const browser = new Browser();
  await browser.register(who);
  return { who, browser };
}

async function connected() {
  const { who, browser } = await registered();
  const state = await browser.pressConnect();
  expect(await browser.comeBack(state, who.google)).toBe(SETTINGS);
  return { who, browser };
}

// Pressing "Continue with Google" with an address no account has.
async function madeByGoogle() {
  const who = person();
  const browser = new Browser();
  const state = await browser.pressContinueWithGoogle();
  expect(await browser.comeBack(state, who.google)).toBe("/dashboard");
  return { who, browser, id: (await saved(who)).id };
}

const giveAgent = (userId: string) =>
  db.composioClawInstance.create({
    data: {
      userId,
      conversations: { create: { title: "Ada's agent" } },
      customAvatars: {
        create: {
          name: "fox",
          mimeType: "image/png",
          data: Buffer.from("fox"),
          rig: {},
        },
      },
    },
  });

describe("connecting Google from Settings", () => {
  it("lets the person sign in with Google from then on", async () => {
    const { who, browser } = await registered();
    expect(await saved(who)).toMatchObject({ verified: false });
    const state = await browser.pressConnect();
    expect(await browser.comeBack(state, who.google)).toBe(SETTINGS);
    expect(await saved(who)).toMatchObject({
      verified: true,
      ways: ["credential", "google"],
    });

    const phone = new Browser();
    const again = await phone.pressContinueWithGoogle();
    expect(await phone.comeBack(again, who.google)).toBe("/dashboard");
    expect(await phone.signedInAs()).toBe(who.email);
    expect((await browser.signIn(who)).status).toBe(200);
  });

  it("doesn't mind capitals in Google's copy of the address", async () => {
    const { who, browser } = await registered();
    const state = await browser.pressConnect();
    const google = { ...who.google, email: who.email.toUpperCase() };
    expect(await browser.comeBack(state, google)).toBe(SETTINGS);
    expect(await saved(who)).toMatchObject({ verified: true });
  });

  it("opens the same account with a Google account of another address", async () => {
    const { who, browser } = await registered();
    const { id } = await saved(who);
    await giveAgent(id);
    const google = { ...who.google, email: `Gmail.${who.email}` };
    const state = await browser.pressConnect();
    expect(await browser.comeBack(state, google)).toBe(SETTINGS);
    expect(await getSignInWays(id)).toMatchObject({
      email: who.email,
      username: who.username,
      providers: [{ accounts: [{ email: `gmail.${who.email}` }] }],
    });

    const people = await db.user.count();
    for (const back of [browser, new Browser()]) {
      await back.signOut();
      const again = await back.pressContinueWithGoogle();
      expect(await back.comeBack(again, google)).toBe("/dashboard");
      expect(await back.signedInAs()).toBe(who.email);
    }
    // That address is proven, not the one the account has.
    expect(await saved(who)).toMatchObject({
      id,
      verified: false,
      ways: ["credential", "google"],
    });
    expect(await db.user.count()).toBe(people);
    expect(
      await db.composioClawInstance.findUnique({
        where: { userId: id },
        select: {
          conversations: { select: { title: true } },
          customAvatars: { select: { name: true } },
        },
      }),
    ).toEqual({
      conversations: [{ title: "Ada's agent" }],
      customAvatars: [{ name: "fox" }],
    });
  });

  it("lists every Google account that opens it", async () => {
    const { who, browser } = await connected();
    const second = {
      ...who.google,
      sub: `${who.google.sub}-b`,
      email: "b@b.b",
    };
    const state = await browser.pressConnect();
    expect(await browser.comeBack(state, second)).toBe(SETTINGS);
    const { providers } = await getSignInWays((await saved(who)).id);
    expect(providers[0]?.accounts.map((a) => a.email).sort()).toEqual(
      [who.email, "b@b.b"].sort(),
    );
  });

  it("says what went wrong, back in Settings, and changes nothing", async () => {
    const other = await connected();
    const { who, browser } = await registered();
    const attempts: [string, GoogleUser][] = [
      ["unable_to_link_account", { ...who.google, email_verified: false }],
      [
        "account_already_linked_to_different_user",
        { ...who.google, sub: other.who.google.sub },
      ],
    ];
    for (const [code, google] of attempts) {
      const state = await browser.pressConnect();
      expect(await browser.comeBack(state, google)).toBe(
        `${SETTINGS}&error=${code}`,
      );
    }
    const state = await browser.pressConnect();
    expect(await browser.land({ state, error: "access_denied" })).toBe(
      `${SETTINGS}&error=access_denied`,
    );
    expect(await saved(who)).toMatchObject({
      verified: false,
      ways: ["credential"],
    });
  });
});

describe("an address somebody else registered first", () => {
  it("stays out of reach of Google sign-in", async () => {
    const { who } = await registered();
    const owner = new Browser();
    const state = await owner.pressContinueWithGoogle();
    expect(await owner.comeBack(state, who.google)).toBe(
      "/login?error=unable_to_link_account",
    );
    expect(await owner.signedInAs()).toBeNull();
    expect(await saved(who)).toMatchObject({
      verified: false,
      ways: ["credential"],
    });
  });

  it("stays out of reach when the stranger connected their own Google", async () => {
    const { who, browser: stranger } = await registered();
    const own = { sub: `own-${who.google.sub}`, email: "own@example.com" };
    const connect = await stranger.pressConnect();
    expect(
      await stranger.comeBack(connect, { ...own, email_verified: true }),
    ).toBe(SETTINGS);
    // Without the password it would pass for an account that Google made.
    const off = await stranger.ask("/unlink-account", {
      providerId: "credential",
    });
    expect(off.status).toBe(403);

    const owner = new Browser();
    const state = await owner.pressContinueWithGoogle();
    expect(await owner.comeBack(state, who.google)).toBe(
      "/login?error=unable_to_link_account",
    );
    expect(await owner.signedInAs()).toBeNull();
    expect(await saved(who)).toMatchObject({
      verified: false,
      ways: ["credential", "google"],
    });
  });

  it("can't be had by claiming to come from Settings", async () => {
    const { who } = await registered();
    const { id } = await saved(who);
    const owner = new Browser();
    const state = await owner.pressContinueWithGoogle({
      link: { userId: id, email: who.email },
      additionalData: { link: { userId: id, email: who.email } },
    });
    expect(await owner.comeBack(state, who.google)).toBe(
      "/login?error=unable_to_link_account",
    );
    expect(await saved(who)).toMatchObject({ ways: ["credential"] });
  });

  // The stranger presses Connect and sends the owner the link to Google.
  it("can't be had with a link finished in another browser", async () => {
    const { who, browser: stranger } = await registered();
    const state = await stranger.pressConnect();
    expect(await new Browser().comeBack(state, who.google)).toBe(
      "/login?error=state_mismatch",
    );
    expect(await saved(who)).toMatchObject({ ways: ["credential"] });
  });
});

describe("an address Google hasn't confirmed", () => {
  it("makes no account, so its owner never shares one", async () => {
    const who = person();
    const unconfirmed = {
      ...who.google,
      sub: `stranger-${who.google.sub}`,
      email_verified: false,
    };
    const stranger = new Browser();
    const state = await stranger.pressContinueWithGoogle();
    expect(await stranger.comeBack(state, unconfirmed)).toBe(
      "/login?error=unverified_email",
    );
    expect(await db.user.count({ where: { email: who.email } })).toBe(0);

    const owner = new Browser();
    const first = await owner.pressContinueWithGoogle();
    expect(await owner.comeBack(first, who.google)).toBe("/dashboard");
    const again = await stranger.pressContinueWithGoogle();
    expect(await stranger.comeBack(again, unconfirmed)).toBe(
      "/login?error=account_not_linked",
    );
    expect(await stranger.signedInAs()).toBeNull();
    expect(await saved(who)).toMatchObject({ verified: true, ways: ["google"] });
  });
});

describe("a connection that went stale on the way", () => {
  it("is refused after signing out or changing accounts", async () => {
    const { who, browser } = await registered();
    const somebody = await registered();
    const out = await browser.pressConnect();
    await browser.signOut();
    expect(await browser.comeBack(out, who.google)).toBe(
      `${SETTINGS}&error=unable_to_link_account`,
    );
    await browser.signIn(who);
    const changed = await browser.pressConnect();
    await browser.signOut();
    await browser.signIn(somebody.who);
    expect(await browser.comeBack(changed, who.google)).toBe(
      `${SETTINGS}&error=unable_to_link_account`,
    );
    for (const each of [who, somebody.who]) {
      expect(await saved(each)).toMatchObject({
        verified: false,
        ways: ["credential"],
      });
    }
  });

  it("counts only in the tab that started last, once, for ten minutes", async () => {
    const { who, browser } = await registered();
    const first = await browser.pressConnect();
    const second = await browser.pressConnect();
    expect(await browser.comeBack(first, who.google)).toBe(
      "/login?error=state_mismatch",
    );
    expect(await browser.comeBack(second, who.google)).toBe(SETTINGS);
    expect(await browser.comeBack(second, who.google)).toBe(
      "/login?error=please_restart_the_process",
    );
    const late = await browser.pressConnect();
    vi.useFakeTimers({ now: Date.now() + 11 * 60_000, toFake: ["Date"] });
    expect(await browser.comeBack(late, who.google)).toBe(
      "/login?error=please_restart_the_process",
    );
  });
});

describe("disconnecting Google", () => {
  const disconnect = (browser: Browser) =>
    browser.ask("/unlink-account", { providerId: "google" });

  it("leaves the password, and signing in with Google connects it again", async () => {
    const { who, browser } = await connected();
    expect((await disconnect(browser)).status).toBe(200);
    expect(await saved(who)).toMatchObject({ ways: ["credential"] });
    expect((await new Browser().signIn(who)).status).toBe(200);

    const phone = new Browser();
    const state = await phone.pressContinueWithGoogle();
    expect(await phone.comeBack(state, who.google)).toBe("/dashboard");
    expect(await saved(who)).toMatchObject({ ways: ["credential", "google"] });
  });

  it("works days after signing in", async () => {
    const { who, browser } = await connected();
    const { id } = await saved(who);
    const days = (n: number) => new Date(Date.now() + n * 24 * 60 * 60_000);
    await db.session.updateMany({
      where: { userId: id },
      data: { createdAt: days(-5), updatedAt: days(-5), expiresAt: days(25) },
    });
    expect((await disconnect(browser)).status).toBe(200);
  });

  it("is refused when nothing else would get the person in", async () => {
    const who = person();
    const browser = new Browser();
    const state = await browser.pressContinueWithGoogle();
    expect(await browser.comeBack(state, who.google)).toBe("/dashboard");
    const { id } = await saved(who);
    expect(await getSignInWays(id)).toMatchObject({
      username: null,
      providers: [{ id: "google", accounts: [{ canDisconnect: false }] }],
    });
    expect((await disconnect(browser)).status).toBe(400);

    // A second account that isn't a password doesn't change that.
    await db.account.create({
      data: { id: `v-${id}`, accountId: "v", providerId: "vercel", userId: id },
    });
    const refused = await disconnect(browser);
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({
      message: "You need this to sign in, so it can't be disconnected.",
    });
    expect(await saved(who)).toMatchObject({ ways: ["google", "vercel"] });
  });

  it("takes off the one that was chosen while another one still works", async () => {
    const { who, browser, id } = await madeByGoogle();
    const strange = { ...who.google, sub: `s-${id}`, email: "s@example.com" };
    const state = await browser.pressConnect();
    expect(await browser.comeBack(state, strange)).toBe(SETTINGS);
    const answer = await browser.ask("/unlink-account", {
      providerId: "google",
      accountId: strange.sub,
    });
    expect(answer.status).toBe(200);
    expect(await getSignInWays(id)).toMatchObject({
      providers: [{ accounts: [{ email: who.email, canDisconnect: false }] }],
    });
  });
});

describe("an empty account that Google made by mistake", () => {
  it("goes, and its Google account opens the one with the password", async () => {
    const { who, browser } = await registered();
    const { id } = await saved(who);
    await giveAgent(id);
    const mistake = await madeByGoogle();
    const google = mistake.who.google;
    const taken = await browser.pressConnect();
    expect(await browser.comeBack(taken, google)).toBe(
      `${SETTINGS}&error=account_already_linked_to_different_user`,
    );

    const page = await mistake.browser.call();
    // Answers typed on the first pages are no agent.
    await db.onboardingState.create({
      data: { userId: mistake.id, currentStep: "name", name: "Luna" },
    });
    expect(await page.getStatus()).toMatchObject({ emptyAccount: "google" });
    await page.removeEmptyAccount();
    expect(await mistake.browser.signedInAs()).toBeNull();
    expect(await db.user.findUnique({ where: { id: mistake.id } })).toBeNull();

    const state = await browser.pressConnect();
    expect(await browser.comeBack(state, google)).toBe(SETTINGS);
    const again = await mistake.browser.pressContinueWithGoogle();
    expect(await mistake.browser.comeBack(again, google)).toBe("/dashboard");
    expect(await mistake.browser.signedInAs()).toBe(who.email);
    expect(
      await db.customAvatar.count({ where: { instance: { userId: id } } }),
    ).toBe(1);
  });

  const things: Record<string, (userId: string) => Promise<object>> = {
    "an agent": giveAgent,
    "a password": (userId) =>
      db.account.create({
        data: {
          id: `p-${userId}`,
          accountId: userId,
          providerId: "credential",
          userId,
        },
      }),
    "a space": (ownerUserId) =>
      db.officeSpace.create({ data: { name: "Team", ownerUserId } }),
    "a place in somebody's space": async (userId) => {
      const { id } = await saved((await registered()).who);
      return db.officeSpace.create({
        data: {
          name: "Team",
          ownerUserId: id,
          members: { create: { userId } },
        },
      });
    },
    "something shared in a space they left": async (userId) => {
      const { id } = await saved((await registered()).who);
      return db.officeSpace.create({
        data: {
          name: "Team",
          ownerUserId: id,
          items: {
            create: { hydraId: userId, kind: "share", label: "x", userId },
          },
        },
      });
    },
    "an agent from outside": (userId) =>
      db.officeAgentPass.create({
        data: {
          userId,
          name: "Bot",
          tokenHash: userId,
          tokenHint: "x",
          expiresAt: new Date(),
        },
      }),
    "what that agent sent": (userId) =>
      db.officeFeed.create({ data: { userId } }),
    "a Radar draft": (actorUserId) =>
      db.radarAction.create({
        data: {
          actorUserId,
          actorEmail: "x@example.com",
          kind: "note",
          riskClass: "r1",
          status: "draft",
          payload: {},
          summary: "x",
        },
      }),
  };
  it.each(Object.keys(things))("stays when it has %s", async (thing) => {
    const { browser, id } = await madeByGoogle();
    await things[thing]!(id);
    const page = await browser.call();
    expect(await page.getStatus()).toMatchObject({ emptyAccount: null });
    await expect(page.removeEmptyAccount()).rejects.toThrow(
      "There is something in this account, so it wasn't removed.",
    );
    expect(await db.user.count({ where: { id } })).toBe(1);
    expect(await browser.signedInAs()).not.toBeNull();
  });

  it("is removed for whoever is signed in to it, and nobody else's is", async () => {
    const { id, browser } = await madeByGoogle();
    const others = [await madeByGoogle(), await registered()];
    const asked = await browser.call();
    await asked.removeEmptyAccount();
    expect(await db.user.count({ where: { id } })).toBe(0);
    for (const { who, browser: theirs } of others) {
      expect(await theirs.signedInAs()).toBe(who.email);
    }
    const nobody = await new Browser().call();
    await expect(nobody.removeEmptyAccount()).rejects.toThrow("UNAUTHORIZED");
  });
});

describe("where only some domains may sign in", () => {
  let anyDomain: typeof auth;
  beforeAll(async () => {
    anyDomain = auth;
    vi.stubEnv("ALLOWED_EMAIL_DOMAINS", "example.com");
    vi.resetModules();
    ({ auth, getSignInWays } = await import("./auth"));
  });
  afterAll(() => {
    auth = anyDomain;
  });

  it("connects no Google account outside them", async () => {
    const { who, browser } = await registered();
    const attempts: [string, string][] = [
      ["me@gmail.com", `${SETTINGS}&error=unable_to_link_account`],
      ["me@sub.example.com", `${SETTINGS}&error=unable_to_link_account`],
      [`work.${who.email}`, SETTINGS],
    ];
    for (const [email, end] of attempts) {
      const state = await browser.pressConnect();
      expect(await browser.comeBack(state, { ...who.google, email })).toBe(end);
      expect((await saved(who)).ways).toHaveLength(end === SETTINGS ? 2 : 1);
    }
    expect(await getSignInWays((await saved(who)).id)).toMatchObject({
      allowedDomains: "@example.com",
    });
  });
});

it("signs out every other browser, and only this person's", async () => {
  const { who, browser } = await registered();
  const somebody = await registered();
  const lost = new Browser();
  await lost.signIn(who);
  expect(await lost.signedInAs()).toBe(who.email);

  expect((await browser.ask("/revoke-other-sessions", {})).status).toBe(200);
  expect(await lost.signedInAs()).toBeNull();
  expect(await browser.signedInAs()).toBe(who.email);
  expect(await somebody.browser.signedInAs()).toBe(somebody.who.email);
  expect((await lost.ask("/revoke-other-sessions", {})).status).toBe(401);
});
