// The agent's memory and search tools on the built-in memory, against a real
// Postgres.
import type { Tool } from "ai";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  startPostgres,
  type TestPostgres,
} from "../../../../../../../tests/db/postgres";
import type * as Env from "~/env";
import type * as Db from "~/server/clients/db";
import type * as Memory from "~/server/memory";
import type * as Tools from "./index";

vi.mock("server-only", () => ({}));

// On a busy machine the first queries take seconds.
vi.setConfig({ testTimeout: 30_000 });

let postgres: TestPostgres;
let db: typeof Db.db;
let env: typeof Env.env;
let memory: typeof Memory;
let createCustomTools: typeof Tools.createCustomTools;

beforeAll(async () => {
  postgres = await startPostgres();
  process.env.DATABASE_URL = postgres.url;
  ({ db } = await import("~/server/clients/db"));
  ({ env } = await import("~/env"));
  memory = await import("~/server/memory");
  ({ createCustomTools } = await import("./index"));
}, 60_000);

afterAll(async () => {
  await db.$disconnect();
  await postgres.close();
});

beforeEach(async () => {
  vi.restoreAllMocks();
  Object.assign(env, { MEMORY_SITE_LIMIT_MB: undefined });
  await db.user.deleteMany();
  await db.user.create({
    data: {
      id: "user-ann",
      name: "Ann",
      email: "ann@example.com",
      instances: { create: [{ id: "ann" }] },
    },
  });
  await db.conversation.create({ data: { id: "c", instanceId: "ann" } });
});

type Options = NonNullable<Parameters<typeof createCustomTools>[2]>;

// A tool as the model calls it.
async function use(
  name: string,
  input: object,
  options: Options = {},
  timezone = "UTC",
) {
  const tools = createCustomTools("ann", timezone, options);
  const tool = tools[name] as Tool<object, Record<string, unknown>>;
  return (await tool.execute!(input, {
    toolCallId: "t",
    messages: [],
  })) as Record<string, unknown>;
}

const document = (id: string, title: string, text: string) =>
  memory.saveDocuments(memory.instanceOwner("ann"), [
    { id, title, text, type: "file", url: "https://example.com/a" },
  ]);

describe("the memory tools", () => {
  it("save to the bucket that is named, find it by name and forget it", async () => {
    const saved = await use(
      "memory_save",
      { content: "Acme renews in June", category: "Product knowledge" },
      { chat: { conversationId: "c", since: new Date() } },
    );
    expect(saved).toMatchObject({ saved: true, category: "product" });
    expect(
      await use("memory_save", { content: "Likes tea", category: "hobbies" }),
    ).toMatchObject({ saved: true, category: "general" });

    const today = new Date().toISOString().slice(0, 10);
    expect(
      await use("memory_search", {
        query: "Acme",
        category: "product knowledge",
      }),
    ).toMatchObject({
      found: true,
      memories: [
        {
          id: saved.id,
          content: "Acme renews in June",
          category: "product",
          savedAt: today,
        },
      ],
    });
    // Only the chat's bucket and General when none is named.
    expect(await use("memory_search", { query: "Acme" })).toMatchObject({
      found: false,
    });

    const forget = { id: saved.id, content: "Acme renews in June" };
    expect(await use("memory_delete", forget)).toMatchObject({ deleted: true });
    expect(await use("memory_delete", forget)).toMatchObject({
      deleted: false,
      error: "There is no memory with that id. Find it with memory_search.",
    });
  });

  it("say why when there is no room", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    Object.assign(env, { MEMORY_SITE_LIMIT_MB: -10_000 });
    expect(await use("memory_save", { content: "Likes tea" })).toMatchObject({
      saved: false,
      error: memory.LIMIT_MESSAGES.siteFull,
    });
    expect(await use("memory_save", { content: " \n" })).toMatchObject({
      saved: false,
      error: "There was nothing to save.",
    });
  });

  it("date a memory as the person's own calendar does", async () => {
    await use("memory_save", { content: "Likes tea" });
    await db.memoryItem.updateMany({
      data: { createdAt: new Date("2026-12-16T06:11:00Z") },
    });
    for (const [timezone, savedAt] of [
      ["America/Los_Angeles", "2026-12-15"],
      ["Europe/Oslo", "2026-12-16"],
    ]) {
      expect(
        await use("memory_search", { query: "tea" }, {}, timezone),
      ).toMatchObject({ memories: [{ savedAt }] });
    }
  });

  it("say one plain sentence when the database fails, and log the rest", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await use("memory_save", { content: "Likes tea" });
    const rename = (from: string, to: string) =>
      db.$executeRawUnsafe(`ALTER TABLE "${from}" RENAME TO "${to}"`);
    await rename("composio_claw_memory_item", "gone");
    try {
      for (const [tool, input] of [
        ["memory_save", { content: "Likes cake" }],
        ["memory_search", { query: "tea" }],
        ["memory_delete", { id: "m", content: "Likes tea" }],
      ] as const) {
        expect((await use(tool, input)).error).toBe(
          "Memory couldn't be reached just now.",
        );
      }
    } finally {
      await rename("gone", "composio_claw_memory_item");
    }
    expect(log.mock.calls.flat().join("\n")).toContain("memoryItem");
  });
});

describe("hydra_search", () => {
  beforeEach(async () => {
    await document("ks_1", "Lease.pdf", "The Oslo office lease ends in May.");
    await use("memory_save", { content: "Moves to Oslo in May" });
    await db.message.create({
      data: {
        id: "m",
        instanceId: "ann",
        conversationId: "c",
        role: "user",
        content: [{ type: "text", text: "Find me a hotel in Oslo" }],
      },
    });
  });

  const kinds = (found: Record<string, unknown>) =>
    (found.results as { sourceType: string }[])
      .map((hit) => hit.sourceType)
      .sort();

  it("looks through files, memories and earlier chats at once", async () => {
    const all = await use("hydra_search", { query: "Oslo" });
    expect(kinds(all)).toEqual(["conversation_turn", "file", "memory"]);
    expect(all.results).toContainEqual(
      expect.objectContaining({
        sourceId: "ks_1",
        title: "Lease.pdf",
        content: expect.stringContaining("lease ends in May") as string,
        metadata: { url: "https://example.com/a" },
      }),
    );
    expect(all.results).toContainEqual(
      expect.objectContaining({
        sourceId: "turn_m",
        content: "User: Find me a hotel in Oslo",
      }),
    );
    expect(
      kinds(await use("hydra_search", { query: "Oslo", type: "memory" })),
    ).toEqual(["memory"]);
    expect(
      kinds(await use("hydra_search", { query: "Oslo", type: "knowledge" })),
    ).toEqual(["conversation_turn", "file"]);
    expect(
      kinds(await use("hydra_search", { query: "Oslo", maxResults: 2 })),
    ).toHaveLength(2);
  });

  it("looks through files only when memory is turned off", async () => {
    for (const type of ["all", "memory", "knowledge"]) {
      expect(
        kinds(
          await use("hydra_search", { query: "Oslo", type }, { memory: false }),
        ),
      ).toEqual(["file"]);
    }
  });

  it("leaves out what the run has in front of it", async () => {
    const chat = { conversationId: "c", since: new Date(0) };
    expect(
      kinds(await use("hydra_search", { query: "hotel" }, { chat })),
    ).toEqual([]);
  });

  it("still answers when the chats can't be searched, and says so", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(db, "$transaction").mockRejectedValue(new Error("too slow"));
    const found = await use("hydra_search", { query: "Oslo" });
    expect(kinds(found)).toEqual(["file", "memory"]);
    expect(found.error).toBe("Earlier chats couldn't be searched just now.");
  });
});
