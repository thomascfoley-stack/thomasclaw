// What Settings and the chat menu do with memory, against a real Postgres.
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
import type * as Db from "~/server/clients/db";
import type * as Env from "~/env";
import type * as Memory from "~/server/memory";
import type { ReconstructedMessage } from "./agent/types";

const mocks = vi.hoisted(() => ({
  distill:
    vi.fn<
      (
        instanceId: string,
        model: string,
        messages: ReconstructedMessage[],
      ) => Promise<string[]>
    >(),
}));

vi.mock("server-only", () => ({}));
vi.mock("~/server/auth", () => ({ auth: {} }));
vi.mock("./agent/compaction/distill-memories", () => ({
  distillMemoriesFromConversation: mocks.distill,
}));

type Session = NonNullable<
  Awaited<ReturnType<typeof createTRPCContext>>["session"]
>;

async function callers() {
  const { createCallerFactory, router } = await import("~/server/api/trpc");
  const { createBucket } = await import("./createBucket");
  const { deleteBucket } = await import("./deleteBucket");
  const { deleteMemory } = await import("./deleteMemory");
  const { getMemories } = await import("./getMemories");
  const { saveConversationToBucket } =
    await import("./saveConversationToBucket");
  const { saveMemory } = await import("./saveMemory");
  const create = createCallerFactory(
    router({
      createBucket,
      deleteBucket,
      deleteMemory,
      getMemories,
      saveConversationToBucket,
      saveMemory,
    }),
  );
  return (id: string) =>
    create({
      headers: new Headers(),
      session: { user: { id: `user-${id}` } } as Session,
    });
}

// On a busy machine the first queries take seconds.
vi.setConfig({ testTimeout: 30_000 });

let postgres: TestPostgres;
let db: typeof Db.db;
let env: typeof Env.env;
let memory: typeof Memory;
let as: Awaited<ReturnType<typeof callers>>;

beforeAll(async () => {
  postgres = await startPostgres();
  process.env.DATABASE_URL = postgres.url;
  ({ db } = await import("~/server/clients/db"));
  ({ env } = await import("~/env"));
  memory = await import("~/server/memory");
  as = await callers();
}, 60_000);

afterAll(async () => {
  await db.$disconnect();
  await postgres.close();
});

beforeEach(async () => {
  Object.assign(env, { MEMORY_SITE_LIMIT_MB: undefined });
  await db.user.deleteMany();
  for (const id of ["ann", "bob"]) {
    await db.user.create({
      data: {
        id: `user-${id}`,
        name: id,
        email: `${id}@example.com`,
        instances: { create: [{ id }] },
      },
    });
  }
});

const texts = async (id: string, bucket?: string) =>
  (await as(id).getMemories({ bucket })).items.map((item) => item.content);

// As a save or a refresh that began before the bucket was deleted.
const saveLate = (id: string, text: string, bucket: string) =>
  memory.saveMemoryItem(memory.instanceOwner("ann"), { id, text, bucket });

describe("the memories in Settings", () => {
  it("lists, searches and deletes only the person's own", async () => {
    const me = as("ann");
    const tea = await me.saveMemory({ content: "Likes green tea" });
    await me.saveMemory({ content: "Owns a red bike", bucket: "personal" });
    await as("bob").saveMemory({ content: "Hates green tea" });

    const list = await me.getMemories({ limit: 1 });
    expect(list).toMatchObject({
      items: [{ content: "Owns a red bike", category: "personal" }],
      nextCursor: "2",
      total: 2,
    });
    expect(list.items[0]?.createdAt).toBeInstanceOf(Date);
    expect(
      (await me.getMemories({ limit: 1, cursor: "2" })).items,
    ).toMatchObject([{ id: tea.id }]);
    expect(await texts("ann", "personal")).toEqual(["Owns a red bike"]);
    expect((await me.getMemories({ query: "tea" })).items).toMatchObject([
      { id: tea.id, content: "Likes green tea", category: "general" },
    ]);

    await as("bob").deleteMemory({ id: tea.id });
    expect(await texts("ann")).toHaveLength(2);
    await expect(me.deleteMemory({ id: tea.id })).resolves.toEqual({
      deleted: true,
    });
    expect(await texts("ann")).toEqual(["Owns a red bike"]);
    // A second click.
    await expect(me.deleteMemory({ id: tea.id })).resolves.toEqual({
      deleted: false,
    });
  });

  it("puts a forgotten one back under its id, where it can be forgotten again", async () => {
    const me = as("ann");
    const { id } = await me.saveMemory({ content: "The code is OSPREY" });
    // The same id is somebody else's memory too.
    await as("bob").saveMemory({ content: "Likes tea", id });
    await me.deleteMemory({ id });
    await expect(
      me.saveMemory({ content: "The code is OSPREY", id }),
    ).resolves.toEqual({ id, bucket: "general" });
    expect(await texts("ann")).toEqual(["The code is OSPREY"]);
    await expect(me.deleteMemory({ id })).resolves.toEqual({ deleted: true });
    expect(await texts("ann")).toEqual([]);
    expect(await texts("bob")).toEqual(["Likes tea"]);
  });

  it("says why when there is no room", async () => {
    Object.assign(env, { MEMORY_SITE_LIMIT_MB: -10_000 });
    await expect(
      as("ann").saveMemory({ content: "Likes tea" }),
    ).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
      message: memory.LIMIT_MESSAGES.siteFull,
    });
  });
});

describe("a deleted bucket", () => {
  it("leaves its memories, files, chats and the default to General", async () => {
    const me = as("ann");
    const trips = await me.createBucket({ label: "Trips" });
    await me.saveMemory({ content: "Oslo in May", bucket: trips.slug });
    await db.composioClawInstance.update({
      where: { id: "ann" },
      data: { activeMemoryBucket: trips.slug },
    });
    await db.conversation.create({
      data: { id: "c", instanceId: "ann", memoryBucket: trips.slug },
    });
    await db.knowledgeSource.create({
      data: {
        instanceId: "ann",
        kind: "url",
        title: "Oslo",
        hydraId: "ks",
        bucketSlug: trips.slug,
      },
    });

    await as("bob")
      .deleteBucket({ id: trips.id })
      .catch(() => undefined);
    expect(await texts("ann", trips.slug)).toEqual(["Oslo in May"]);
    await me.deleteBucket({ id: trips.id });

    expect(await texts("ann", "general")).toEqual(["Oslo in May"]);
    expect(await db.memoryItem.findMany({ select: { bucket: true } })).toEqual([
      { bucket: "general" },
    ]);
    expect(
      await db.composioClawInstance.findUnique({
        where: { id: "ann" },
        select: { activeMemoryBucket: true },
      }),
    ).toEqual({ activeMemoryBucket: "general" });
    expect(await db.conversation.findFirst()).toMatchObject({
      memoryBucket: null,
    });
    expect(await db.knowledgeSource.findFirst()).toMatchObject({
      bucketSlug: "general",
    });
  });

  it("stays whole when something in between fails", async () => {
    const me = as("ann");
    const trips = await me.createBucket({ label: "Trips" });
    await me.saveMemory({ content: "Oslo in May", bucket: trips.slug });
    await postgres.exec(`
      CREATE FUNCTION no() RETURNS trigger LANGUAGE plpgsql AS
        $$ BEGIN RAISE EXCEPTION 'no'; END $$;
      CREATE TRIGGER no BEFORE DELETE ON composio_claw_memory_bucket
        FOR EACH ROW EXECUTE FUNCTION no();
    `);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(me.deleteBucket({ id: trips.id })).rejects.toThrow();
    await postgres.exec("DROP FUNCTION no() CASCADE");
    expect(await texts("ann", trips.slug)).toEqual(["Oslo in May"]);
  });

  it("doesn't get back what was saved to it late, under a new one's name", async () => {
    const me = as("ann");
    const first = await me.createBucket({ label: "Trips" });
    await me.deleteBucket({ id: first.id });
    await saveLate("late", "Oslo in May", "trips");
    await db.knowledgeSource.create({
      data: {
        instanceId: "ann",
        kind: "url",
        title: "Oslo",
        hydraId: "ks",
        bucketSlug: "trips",
      },
    });
    expect(await texts("ann", "general")).toEqual(["Oslo in May"]);

    const second = await me.createBucket({ label: "Trips" });
    expect(second.slug).toBe("trips");
    expect(await texts("ann", "trips")).toEqual([]);
    expect(await texts("ann", "general")).toEqual(["Oslo in May"]);
    expect(await db.knowledgeSource.findFirst()).toMatchObject({
      bucketSlug: "general",
    });
  });

  it("can't have the name of one that is there", async () => {
    await saveLate("m", "Oslo in May", "sales");
    await expect(
      as("ann").createBucket({ label: "sales" }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await texts("ann", "sales")).toEqual(["Oslo in May"]);
  });
});

describe("a new bucket", () => {
  it("can have a name in any script", async () => {
    const me = as("ann");
    const labels = ["משפחה", "家族", "日程 2026", "会議 2026", "Über", "Äber"];
    for (const label of labels) {
      const bucket = await me.createBucket({ label });
      expect(bucket.label).toBe(label);
      expect(bucket.slug).toMatch(/^[a-z0-9-]{1,40}$/);
      await me.saveMemory({ content: label, bucket: bucket.slug });
      expect(await texts("ann", bucket.slug)).toEqual([label]);
    }
    await expect(me.createBucket({ label: "家族" })).rejects.toMatchObject({
      code: "CONFLICT",
    });
  });

  it("needs a letter or a number in its name", async () => {
    await expect(as("ann").createBucket({ label: "!?" })).rejects.toThrow(
      "Give the bucket a name with at least one letter or number.",
    );
  });
});

describe("saving a chat to a bucket", () => {
  const say = (text: string, memoryOff = false) =>
    db.message.create({
      data: {
        instanceId: "ann",
        conversationId: "c",
        role: "user",
        content: [{ type: "text", text }],
        memoryOff,
      },
    });

  beforeEach(async () => {
    await db.conversation.create({ data: { id: "c", instanceId: "ann" } });
    mocks.distill.mockReset().mockResolvedValue(["Moves to Oslo", "Has a cat"]);
  });

  it("keeps what matters, without the turns kept out of memory", async () => {
    await say("I'm moving to Oslo with my cat.");
    await say("My PIN is 4711. Don't save this.", true);
    await expect(
      as("ann").saveConversationToBucket({
        conversationId: "c",
        bucketSlug: "personal",
      }),
    ).resolves.toEqual({ savedCount: 2 });
    expect(JSON.stringify(mocks.distill.mock.calls)).toContain("Oslo");
    expect(JSON.stringify(mocks.distill.mock.calls)).not.toContain("4711");
    expect((await texts("ann", "personal")).sort()).toEqual([
      "Has a cat",
      "Moves to Oslo",
    ]);
    expect(
      await db.memoryItem.findMany({
        distinct: ["conversationId"],
        select: { conversationId: true },
      }),
    ).toEqual([{ conversationId: "c" }]);
  });

  it("says why when there is no room", async () => {
    await say("I'm moving to Oslo with my cat.");
    Object.assign(env, { MEMORY_SITE_LIMIT_MB: -10_000 });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(
      as("ann").saveConversationToBucket({
        conversationId: "c",
        bucketSlug: "personal",
      }),
    ).rejects.toThrow(memory.LIMIT_MESSAGES.siteFull);
  });
});
