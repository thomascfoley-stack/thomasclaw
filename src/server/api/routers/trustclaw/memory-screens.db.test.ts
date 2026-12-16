// What the memory screens read on a site without HydraDB, against a real
// Postgres (tests/db/postgres.ts).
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
} from "../../../../../tests/db/postgres";
import type { createTRPCContext } from "~/server/api/trpc";
import type * as Trpc from "~/server/api/trpc";
import type * as Db from "~/server/clients/db";
import type * as Memory from "~/server/memory";
import type * as Graph from "./getHydraGraph";
import type * as Memories from "./getMemories";
import type * as Entity from "./getMemoryEntity";
import type * as Usage from "./getMemoryUsage";

vi.mock("~/server/auth", () => ({ auth: {} }));

type Session = NonNullable<
  Awaited<ReturnType<typeof createTRPCContext>>["session"]
>;

let postgres: TestPostgres;
let db: typeof Db.db;
let memory: typeof Memory;
let as: (userId: string) => ReturnType<typeof callerFor>;

function callerFor(
  { createCallerFactory, router }: typeof Trpc,
  procedures: typeof Graph & typeof Memories & typeof Entity & typeof Usage,
  userId: string,
) {
  const { getHydraGraph, getMemories, getMemoryEntity, getMemoryUsage } =
    procedures;
  return createCallerFactory(
    router({ getHydraGraph, getMemories, getMemoryEntity, getMemoryUsage }),
  )({
    headers: new Headers(),
    session: { user: { id: userId } } as Session,
  });
}

beforeAll(async () => {
  postgres = await startPostgres();
  process.env.DATABASE_URL = postgres.url;
  ({ db } = await import("~/server/clients/db"));
  memory = await import("~/server/memory");
  const trpc = await import("~/server/api/trpc");
  const procedures = {
    ...(await import("./getHydraGraph")),
    ...(await import("./getMemories")),
    ...(await import("./getMemoryEntity")),
    ...(await import("./getMemoryUsage")),
  };
  as = (userId) => callerFor(trpc, procedures, userId);
}, 60_000);

afterAll(async () => {
  await db.$disconnect();
  await postgres.close();
});

beforeEach(async () => {
  await db.user.deleteMany();
  for (const id of ["ann", "bob"]) {
    await db.user.create({
      data: {
        id,
        name: id,
        email: `${id}@example.com`,
        instances: { create: [{ id: `${id}-agent` }] },
      },
    });
  }
});

const ann = { instanceId: "ann-agent" };
const bob = { instanceId: "bob-agent" };

const save = (id: string, text: string, more: Partial<Memory.NewMemory> = {}) =>
  memory.saveMemoryItem(ann, { id, text, bucket: "general", ...more });

async function addFile(hydraId: string, title: string, text: string) {
  await memory.saveDocuments(ann, [{ id: hydraId, title, type: "file", text }]);
  await db.knowledgeSource.create({
    data: { ...ann, hydraId, title, bucketSlug: "sales", kind: "file" },
  });
}

const labels = (nodes: { label: string }[]) => nodes.map((n) => n.label).sort();

describe("getMemories", () => {
  it("lists the newest first with their dates, a page at a time", async () => {
    await save("old", "Old one", { at: new Date("2026-01-02T03:04:05Z") });
    await save("new", "New one", { at: new Date("2026-05-06T07:08:09Z") });
    const first = await as("ann").getMemories({ limit: 1 });
    expect(first.items).toEqual([
      {
        id: "new",
        content: "New one",
        category: "general",
        createdAt: new Date("2026-05-06T07:08:09Z"),
      },
    ]);
    expect(first.total).toBe(2);
    const second = await as("ann").getMemories({
      limit: 1,
      cursor: first.nextCursor,
    });
    expect(second.items.map((m) => m.id)).toEqual(["old"]);
    expect(second.nextCursor).toBeUndefined();
  });

  it("searches as somebody types, in one bucket or all, with real dates", async () => {
    const at = new Date("2026-05-06T07:08:09Z");
    await save("tea", "Ann prefers Darjeeling tea", { at, bucket: "personal" });
    await save("deal", "Globex pays in Darjeeling", { at, bucket: "sales" });
    await save("other", "Standup is at nine", { at });
    const search = async (query: string, bucket?: string) =>
      (await as("ann").getMemories({ limit: 50, query, bucket })).items;

    for (const typed of ["darj", "Darjeel", "darjeeling"]) {
      expect((await search(typed)).map((m) => m.id).sort()).toEqual([
        "deal",
        "tea",
      ]);
    }
    const [only, ...none] = await search("darjeeling", "sales");
    expect(only).toMatchObject({
      id: "deal",
      category: "sales",
      createdAt: at,
    });
    expect(none).toEqual([]);
    expect(await search("lighthouse")).toEqual([]);
  });

  it("never shows somebody else's", async () => {
    await memory.saveMemoryItem(bob, {
      id: "bob",
      text: "Bob's secret",
      bucket: "general",
    });
    const mine = as("ann");
    expect((await mine.getMemories({ limit: 50 })).items).toEqual([]);
    expect(
      (await mine.getMemories({ limit: 50, query: "secret" })).items,
    ).toEqual([]);
    expect((await mine.getHydraGraph({})).nodes).toEqual([]);
    expect(
      await mine.getMemoryEntity({ entity: "secret", node: "memory:bob" }),
    ).toEqual({ memories: [], documents: [] });
  });
});

describe("getMemoryUsage", () => {
  it("says how much room is used", async () => {
    await save("one", "x".repeat(1000));
    expect(await as("ann").getMemoryUsage()).toEqual({
      items: 1,
      bytes: 1000,
      limitItems: memory.OWNER_LIMIT_ITEMS,
      limitBytes: memory.OWNER_LIMIT_BYTES,
    });
  });
});

describe("the graph", () => {
  it("is empty, not off, while nothing is saved", async () => {
    await db.conversation.create({
      data: { ...ann, title: "Scout", isAgent: true },
    });
    const graph = await as("ann").getHydraGraph({});
    expect(graph).toMatchObject({
      status: "ok",
      builtIn: true,
      nodes: [],
      totals: { evidence: 0 },
      truncated: false,
    });
  });

  it("says something with three memories", async () => {
    await save("1", "Globex renews in March");
    await save("2", "Call Ann Lee at Globex about the renewal", {
      bucket: "sales",
    });
    await save("3", "The office plant needs water");
    const { nodes, edges } = await as("ann").getHydraGraph({});
    expect(labels(nodes)).toEqual([
      "Call Ann Lee at Globex about the renewal",
      "General",
      "Globex",
      "Globex renews in March",
      "Sales",
      "The office plant needs water",
    ]);
    expect(edges).toHaveLength(5);
  });

  it("draws who saved what, and where files are", async () => {
    const scout = await db.conversation.create({
      data: { ...ann, title: "Scout", isAgent: true, memoryBucket: "sales" },
    });
    const thread = await db.conversation.create({
      data: { ...ann, title: "Thread", threadParentId: scout.id },
    });
    const chat = await db.conversation.create({
      data: { ...ann, title: "New chat" },
    });
    await db.conversation.create({ data: { ...ann, title: "Saved nothing" } });
    await save("by-thread", "Budget is fixed", { conversationId: thread.id });
    await save("by-chat", "Lunch is at noon", { conversationId: chat.id });
    await save("by-deleted", "Parking is free", { conversationId: "gone" });
    await addFile("ks_1", "Price list.pdf", "All prices in euros");

    const { nodes, edges, sources } = await as("ann").getHydraGraph({});
    // What is saved, not the dots it touches.
    expect(sources).toEqual([
      { kind: "memory", count: 3 },
      { kind: "file", count: 1 },
    ]);
    const name = new Map(nodes.map((n) => [n.id, `${n.type} ${n.label}`]));
    expect(
      edges
        .map((e) =>
          [name.get(e.source), e.predicates[0]!.label, name.get(e.target)].join(
            " | ",
          ),
        )
        .sort(),
    ).toEqual([
      "agent Scout | saved | memory Budget is fixed",
      "agent Scout | saves to | bucket Sales",
      "chat New chat | saved | memory Lunch is at noon",
      "file Price list.pdf | saved in | bucket Sales",
      "memory Budget is fixed | saved in | bucket General",
      "memory Lunch is at noon | saved in | bucket General",
      "memory Parking is free | saved in | bucket General",
    ]);
  });

  it("keeps things with the same name apart", async () => {
    await db.memoryBucket.create({
      data: { ...ann, slug: "globex", label: "Globex" },
    });
    await db.conversation.create({
      data: { ...ann, title: "Globex", isAgent: true, memoryBucket: "globex" },
    });
    await save("1", "Globex", { bucket: "globex" });
    await save("2", "Invoices go to Globex", { bucket: "globex" });
    const { nodes } = await as("ann").getHydraGraph({});
    expect(
      nodes.flatMap((n) => (n.label === "Globex" ? [n.type] : [])).sort(),
    ).toEqual(["agent", "bucket", "memory", "shared word"]);
  });

  it("draws what agents outside the app sent, and who sent it", async () => {
    await memory.saveDocuments(
      ann,
      ["Deployed the site", "Deployed the docs"].map((text, i) => ({
        id: `gb_${i}`,
        title: text,
        type: "bot_message",
        text,
        metadata: { bot: "Grok Bot" },
        auto: true,
      })),
    );
    const { nodes } = await as("ann").getHydraGraph({});
    expect(nodes.map((n) => `${n.type} ${n.label}`).sort()).toEqual([
      "agent Grok Bot",
      "note Deployed the docs",
      "note Deployed the site",
      "shared word Deployed",
    ]);
    const opened = await as("ann").getMemoryEntity({
      node: "bot:Grok Bot",
      entity: "Grok Bot",
    });
    expect(opened.documents.map((d) => d.id).sort()).toEqual(["gb_0", "gb_1"]);
  });

  it("puts what was in a deleted bucket in General", async () => {
    await save("1", "Lease ends in June", { bucket: "gone" });
    const { edges } = await as("ann").getHydraGraph({});
    expect(edges.map((e) => [e.source, e.target])).toEqual([
      ["memory:1", "bucket:general"],
    ]);
  });

  it("opens a node with what it stands for", async () => {
    const scout = await db.conversation.create({
      data: { ...ann, title: "Scout", isAgent: true },
    });
    const thread = await db.conversation.create({
      data: { ...ann, title: "Thread", threadParentId: scout.id },
    });
    await save("1", "Globex renews in March", { conversationId: thread.id });
    await save("2", "Invoices go to Globex", { bucket: "sales" });
    await save("3", "Globally, sales are up");
    await addFile("ks_1", "Globex contract.pdf", "Signed by both parties.");
    const open = async (node: string, entity = "x") => {
      const found = await as("ann").getMemoryEntity({ node, entity });
      return [...found.memories, ...found.documents].map((m) => m.id).sort();
    };

    expect(await open("word:globex", "Globex")).toEqual(["1", "2", "ks_1"]);
    expect(await open("word:invoice", "invoice")).toEqual(["2"]);
    expect(await open("bucket:sales", "Sales")).toEqual(["2", "ks_1"]);
    expect(await open("bucket:general", "General")).toEqual(["1", "3"]);
    expect(await open(`chat:${scout.id}`, "Scout")).toEqual(["1"]);
    expect(await open("memory:2")).toEqual(["2"]);
    expect(await open("document:ks_1")).toEqual(["ks_1"]);
    expect(await open("memory:deleted")).toEqual([]);
  });

  it("is quick for a full account", async () => {
    // As many as one account can hold: its own items and what feeds wrote.
    await postgres.exec(`
      INSERT INTO composio_claw_memory_item
        ("ownerId", "kind", "id", "instanceId", "title", "type", "bucket", "auto", "contentHash", "sizeBytes", "createdAt", "updatedAt")
      SELECT 'ann-agent', k.kind, k.kind || k.auto || n, 'ann-agent', 'Item ' || n, k.kind,
        CASE k.kind WHEN 'memory' THEN 'general' END, k.auto, md5(n::text), 1500,
        TIMESTAMP '2026-01-01' + n * INTERVAL '1 minute', now()
      FROM (VALUES ('memory', false, 4000), ('document', false, 1000), ('document', true, 1500)) k(kind, auto, many),
        generate_series(1, k.many) n;
      INSERT INTO composio_claw_memory_passage ("ownerId", "kind", "itemId", "seq", "text")
      SELECT "ownerId", "kind", "id", 0, 'Project Number' || (substr("contentHash", 1, 2)) || ' ' || (
        SELECT string_agg(substr(md5("id" || word), 1, 2 + word % 3) || 'ing', ' ') FROM generate_series(1, 100) word
      )
      FROM composio_claw_memory_item;
    `);
    // Many times what it takes, because the machine that runs this may be busy.
    const timed = async <T>(read: Promise<T>): Promise<T> => {
      const started = performance.now();
      const result = await read;
      expect(performance.now() - started).toBeLessThan(15_000);
      return result;
    };
    const graph = await timed(as("ann").getHydraGraph({}));
    expect(graph.totals.evidence).toBe(6_500);
    expect(graph.truncated).toBe(true);
    expect(graph.nodes.length).toBeLessThanOrEqual(1_200);
    expect(graph.edges.length).toBeLessThanOrEqual(3_000);
    expect(graph.types.map((t) => t.type)).toEqual([
      "memory",
      "shared word",
      "file",
      "bucket",
      "note",
    ]);
    const word = graph.nodes.find((node) => node.type === "shared word")!;
    const opened = await timed(
      as("ann").getMemoryEntity({ node: word.id, entity: word.label }),
    );
    expect(opened.memories.length + opened.documents.length).toBe(20);
    expect(opened.more).toBe(true);
  }, 180_000);
});
