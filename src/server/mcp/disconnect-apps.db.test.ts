// What "Sign out everywhere else" does to connected apps: the real consent,
// token endpoint and connector, against a real Postgres.
import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { startPostgres, type TestPostgres } from "../../../tests/db/postgres";
import type * as AuthRoute from "~/app/api/auth/[...all]/route";
import type * as Trpc from "~/server/api/trpc";
import type * as Router from "~/server/api/routers/mcp";
import type * as Db from "~/server/clients/db";
import type * as Handler from "./handler";

vi.mock("~/server/api/routers/trustclaw/activity-memory", () => ({
  recordActivity: vi.fn(),
}));

const SITE = "http://localhost:3000";
const CALLBACK = "http://localhost:6274/callback";

let postgres: TestPostgres;
let db: typeof Db.db;
let POST: typeof AuthRoute.POST;
let trpc: typeof Trpc;
let mcpRouter: typeof Router.mcpRouter;
let handleMcpRequest: typeof Handler.handleMcpRequest;

beforeAll(async () => {
  postgres = await startPostgres();
  vi.stubEnv("DATABASE_URL", postgres.url);
  vi.stubEnv("NEXT_PUBLIC_APP_URL", SITE);
  vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-test-secret-test-secret-00");
  ({ db } = await import("~/server/clients/db"));
  ({ POST } = await import("~/app/api/auth/[...all]/route"));
  trpc = await import("~/server/api/trpc");
  ({ mcpRouter } = await import("~/server/api/routers/mcp"));
  ({ handleMcpRequest } = await import("./handler"));
}, 120_000);

afterAll(async () => {
  vi.unstubAllEnvs();
  await db.$disconnect();
  await postgres.close();
});

const ask = (path: string, body: object) =>
  POST(
    new Request(`${SITE}/api/auth${path}`, {
      method: "POST",
      headers: { origin: SITE, "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

// Somebody signed in, as the pages call the server for them.
async function person(username: string) {
  const response = await ask("/sign-up/email", {
    username,
    email: `${username}@example.com`,
    name: username,
    password: "a-long-password-1",
  });
  const { user } = (await response.json()) as { user: { id: string } };
  await db.composioClawInstance.create({ data: { userId: user.id } });
  const cookie = response.headers
    .getSetCookie()
    .map((line) => line.split(";")[0])
    .join("; ");
  const headers = new Headers({ host: "localhost:3000", cookie });
  return trpc.createCallerFactory(mcpRouter)(
    await trpc.createTRPCContext({ headers }),
  );
}
type Person = Awaited<ReturnType<typeof person>>;

type Tokens = { access_token: string; refresh_token: string; error?: string };

// An app the person approves. It fetches its tokens when told to.
async function approvedApp(who: Person) {
  const registered = await ask("/mcp/register", {
    client_name: "Helper",
    redirect_uris: [CALLBACK],
    token_endpoint_auth_method: "none",
  });
  const { client_id } = (await registered.json()) as { client_id: string };
  const verifier = randomBytes(32).toString("base64url");
  const { redirectTo } = await who.authorize({
    client_id,
    redirect_uri: CALLBACK,
    response_type: "code",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    decision: "approve",
  });
  const code = new URL(redirectTo).searchParams.get("code");
  const token = async (body: object) => {
    const response = await ask("/mcp/token", { client_id, ...body });
    return (await response.json()) as Tokens;
  };
  return {
    fetchTokens: () =>
      token({
        grant_type: "authorization_code",
        code,
        redirect_uri: CALLBACK,
        code_verifier: verifier,
      }),
    renew: ({ refresh_token }: Tokens) =>
      token({ grant_type: "refresh_token", refresh_token }),
  };
}

async function use({ access_token }: Tokens) {
  const response = await handleMcpRequest(
    new Request(`${SITE}/api/mcp`, {
      method: "POST",
      headers: {
        host: "localhost:3000",
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${access_token}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    }),
  );
  return response.status;
}

it("ends every app the person connected, and nobody else's", async () => {
  const ann = await person("ann");
  const bob = await person("bob");
  const app = await approvedApp(ann);
  const tokens = await app.fetchTokens();
  const renewed = await app.renew(tokens);
  const waiting = await approvedApp(ann);
  const bobs = await approvedApp(bob);
  const bobsTokens = await bobs.fetchTokens();
  const bobsWaiting = await approvedApp(bob);
  expect(await use(renewed)).toBe(200);

  await ann.disconnectApps();

  expect(await use(tokens)).toBe(401);
  expect(await use(renewed)).toBe(401);
  expect(await app.renew(tokens)).toMatchObject({ error: "invalid_grant" });
  expect(await app.renew(renewed)).toMatchObject({ error: "invalid_grant" });
  expect(await waiting.fetchTokens()).toMatchObject({ error: "invalid_grant" });

  expect(await use(bobsTokens)).toBe(200);
  expect(await use(await bobs.renew(bobsTokens))).toBe(200);
  expect(await use(await bobsWaiting.fetchTokens())).toBe(200);
  const again = await approvedApp(ann);
  expect(await use(await again.fetchTokens())).toBe(200);
});
