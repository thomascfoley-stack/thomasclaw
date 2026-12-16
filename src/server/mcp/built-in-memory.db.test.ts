// The connector's memory tools on the built-in memory: real requests to the
// endpoint, against a real Postgres.
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { startPostgres, type TestPostgres } from "../../../tests/db/postgres";
import type * as Env from "~/env";
import type * as Db from "~/server/clients/db";
import type * as Memory from "~/server/memory";
import type * as Handler from "./handler";

vi.mock("server-only", () => ({}));
vi.mock("~/server/auth", () => ({ userPassesSignInGate: () => true }));

// On a busy machine the first queries take seconds.
vi.setConfig({ testTimeout: 30_000 });

let postgres: TestPostgres;
let db: typeof Db.db;
let env: typeof Env.env;
let memory: typeof Memory;
let handleMcpRequest: typeof Handler.handleMcpRequest;

beforeAll(async () => {
  postgres = await startPostgres();
  process.env.DATABASE_URL = postgres.url;
  ({ db } = await import("~/server/clients/db"));
  ({ env } = await import("~/env"));
  memory = await import("~/server/memory");
  ({ handleMcpRequest } = await import("./handler"));
}, 60_000);

afterAll(async () => {
  await db.$disconnect();
  await postgres.close();
});

beforeEach(async () => {
  Object.assign(env, { MEMORY_SITE_LIMIT_MB: undefined });
  await db.user.deleteMany();
  await db.oauthApplication.deleteMany();
  await db.oauthApplication.create({
    data: {
      id: "app",
      clientId: "client",
      name: "Claude",
      redirectUrls: "",
      type: "public",
    },
  });
  const later = new Date(Date.now() + 3_600_000);
  for (const id of ["ann", "bob"]) {
    await db.user.create({
      data: {
        id: `user-${id}`,
        name: id,
        email: `${id}@example.com`,
        emailVerified: true,
        instances: { create: [{ id }] },
        oauthTokens: {
          create: [
            {
              id: `token-${id}`,
              accessToken: `token-${id}`,
              refreshToken: `refresh-${id}`,
              accessTokenExpiresAt: later,
              refreshTokenExpiresAt: later,
              clientId: "client",
              scopes: "",
            },
          ],
        },
      },
    });
  }
});

type Reply = {
  result: {
    isError?: boolean;
    content: { text: string }[];
    tools: { name: string; description: string }[];
    instructions: string;
  };
};

async function rpc(who: string, method: string, params: object = {}) {
  const response = await handleMcpRequest(
    new Request("http://localhost:3000/api/mcp", {
      method: "POST",
      headers: {
        host: "localhost:3000",
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer token-${who}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
  );
  return ((await response.json()) as Reply).result;
}

async function call(who: string, name: string, input: object) {
  const { isError, content } = await rpc(who, "tools/call", {
    name,
    arguments: input,
  });
  const text = content[0]!.text;
  return isError ? { error: text } : (JSON.parse(text) as object);
}

describe("the connector, without HydraDB", () => {
  it("saves a memory and finds it again, for that person only", async () => {
    expect(
      await call("ann", "save_memory", {
        content: "Prefers morning meetings",
        bucket: "Sales",
      }),
    ).toMatchObject({ saved: true, bucket: "sales" });
    const [item] = (
      await memory.listMemories(memory.instanceOwner("ann"), {
        page: 1,
        limit: 5,
      })
    ).items;
    expect(item?.metadata).toMatchObject({
      origin: "mcp_connector",
      source: "mcp:Claude",
      authorized_by: "user-ann",
    });

    const query = "morning meetings";
    const mine = {
      found: 1,
      memories: [
        { id: item?.id, bucket: "sales", text: "Prefers morning meetings" },
      ],
    };
    expect(await call("ann", "search_memories", { query })).toMatchObject(mine);
    expect(
      await call("ann", "search_memories", { query, bucket: "sales" }),
    ).toMatchObject(mine);
    expect(
      await call("ann", "search_memories", { query, bucket: "general" }),
    ).toMatchObject({ found: 0 });
    expect(await call("bob", "search_memories", { query })).toMatchObject({
      found: 0,
    });
  });

  it("searches files and past chats, and memories when asked", async () => {
    await memory.saveDocuments(memory.instanceOwner("ann"), [
      {
        id: "ks_1",
        title: "Lease.pdf",
        type: "file",
        text: "The lease for the Oslo office ends in May.",
      },
    ]);
    await call("ann", "save_memory", { content: "Moves to Oslo" });
    await db.conversation.create({
      data: { id: "c", instanceId: "ann", title: "Travel" },
    });
    await db.message.create({
      data: {
        id: "m",
        instanceId: "ann",
        conversationId: "c",
        role: "user",
        content: [{ type: "text", text: "Find a hotel in Oslo" }],
      },
    });

    const types = async (who: string, input: object) => {
      const { results } = (await call(who, "search_knowledge", {
        query: "Oslo",
        ...input,
      })) as { results: { type: string; title?: string }[] };
      return results.map((hit) => hit.type).sort();
    };
    expect(await types("ann", {})).toEqual(["conversation_turn", "file"]);
    expect(await types("ann", { include_memories: true })).toEqual([
      "conversation_turn",
      "file",
      "memory",
    ]);
    expect(await types("bob", { include_memories: true })).toEqual([]);
  });

  it("says why when there is no room", async () => {
    Object.assign(env, { MEMORY_SITE_LIMIT_MB: -10_000 });
    expect(await call("ann", "save_memory", { content: "Likes tea" })).toEqual({
      error: memory.LIMIT_MESSAGES.siteFull,
    });
  });

  it("doesn't promise what only HydraDB has", async () => {
    const { tools } = await rpc("ann", "tools/list");
    const search = tools.find((tool) => tool.name === "search_knowledge");
    expect(search?.description).toContain("uploaded files");
    expect(search?.description).not.toMatch(/synced|transcripts|CRM/);
    const { instructions } = await rpc("ann", "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "test", version: "1" },
    });
    expect(instructions).toContain("uploaded files");
    expect(instructions).not.toMatch(/synced|Slack/);
  });
});
