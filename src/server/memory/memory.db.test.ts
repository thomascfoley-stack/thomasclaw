// The module against a real Postgres (tests/db/postgres.ts).
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { startPostgres, type TestPostgres } from "../../../tests/db/postgres";
import type * as Env from "~/env";
import type * as Db from "~/server/clients/db";
import type * as Memory from "./index";
import { MB, SITE_MARGIN_MB } from "./limits";
import type { MemoryClient } from "./owner";
import type * as Usage from "./usage";

let postgres: TestPostgres;
let memory: typeof Memory;
let usage: typeof Usage;
let db: typeof Db.db;
let env: typeof Env.env;

beforeAll(async () => {
  postgres = await startPostgres();
  // The client reads it when it is imported.
  process.env.DATABASE_URL = postgres.url;
  ({ db } = await import("~/server/clients/db"));
  ({ env } = await import("~/env"));
  memory = await import("./index");
  usage = await import("./usage");
}, 60_000);

afterAll(async () => {
  await db.$disconnect();
  await postgres.close();
});

beforeEach(async () => {
  await db.user.deleteMany();
  await db.user.create({
    data: {
      id: "user",
      name: "Ann",
      email: "ann@example.com",
      instances: { create: [{ id: "ann" }] },
      spacesOwned: { create: [{ id: "team", name: "Team" }] },
    },
  });
  await db.user.create({
    data: {
      id: "other",
      name: "Bob",
      email: "bob@example.com",
      instances: { create: [{ id: "bob" }] },
    },
  });
  Object.assign(env, { MEMORY_SITE_LIMIT_MB: undefined });
  usage.forgetSiteMemoryBytes();
});

const ann = { instanceId: "ann" };
const bob = { instanceId: "bob" };
const team = { spaceId: "team" };

const save = (
  owner: typeof ann | typeof team,
  id: string,
  text: string,
  bucket = "general",
) => memory.saveMemoryItem(owner, { id, text, bucket });
const file = (id: string, text: string, title = id) => ({
  id,
  title,
  type: "file",
  text,
});
const texts = (items: { text: string }[]) => items.map((item) => item.text);
const ids = (items: { id: string }[]) => items.map((item) => item.id);
const find = async (query: string, owner: typeof ann | typeof team = ann) =>
  ids(await memory.searchItems(owner, { query, limit: 10 }));

// Rows as a full account has them, without writing each one.
async function fill(auto: boolean, items: number, bytes: number) {
  await postgres.exec(`
    INSERT INTO composio_claw_memory_item
      ("ownerId", "kind", "id", "instanceId", "title", "type", "auto", "contentHash", "sizeBytes", "createdAt", "updatedAt")
    SELECT 'ann', 'document', 'old' || n, 'ann', 'old', 'note', ${auto}, 'x', ${bytes},
      TIMESTAMP '2020-01-01' + n * INTERVAL '1 minute', now()
    FROM generate_series(1, ${items}) n;
  `);
}

describe("owners", () => {
  it("keeps the same id apart for two people and a space", async () => {
    await save(ann, "same", "Ann likes tea");
    await save(bob, "same", "Bob likes tea");
    await save(team, "same", "The team likes tea");
    await memory.saveDocuments(ann, [file("same", "Ann's tea file")]);

    for (const [owner, mine] of [
      [ann, "Ann likes tea"],
      [bob, "Bob likes tea"],
      [team, "The team likes tea"],
    ] as const) {
      const page = await memory.listMemories(owner, { page: 1, limit: 10 });
      expect(texts(page.items)).toEqual([mine]);
      expect(texts(await memory.getItems(owner, "memory", ["same"]))).toEqual([
        mine,
      ]);
      expect(texts(await memory.memoriesAfter(owner, { limit: 10 }))).toEqual([
        mine,
      ]);
      const hits = await memory.searchItems(owner, {
        query: "tea",
        kind: "memory",
        limit: 10,
        fill: "recent",
      });
      expect(texts(hits)).toEqual([mine]);
      const recall = await memory.recallMemories(owner, {
        query: "tea",
        buckets: ["general"],
        maxItems: 5,
        maxChars: 500,
      });
      expect(texts(recall.memories)).toEqual([mine]);
    }

    await save(bob, "same", "Bob likes coffee");
    await memory.removeItems(bob, "memory", ["same"]);
    expect(await memory.memoryUsage(bob)).toMatchObject({ items: 0, bytes: 0 });
    expect(texts(await memory.getItems(ann, "memory", ["same"]))).toEqual([
      "Ann likes tea",
    ]);
    expect(texts(await memory.getItems(ann, "document", ["same"]))).toEqual([
      "Ann's tea file",
    ]);
    expect(texts(await memory.getItems(team, "memory", ["same"]))).toEqual([
      "The team likes tea",
    ]);
  });

  it("refuses to run without exactly one owner", async () => {
    const missing = { instanceId: undefined } as unknown as typeof ann;
    const both = {
      instanceId: "ann",
      spaceId: "team",
    } as unknown as typeof ann;
    for (const owner of [missing, both, { instanceId: "" }]) {
      await expect(
        memory.listMemories(owner, { page: 1, limit: 1 }),
      ).rejects.toThrow("exactly one owner");
      await expect(
        memory.searchItems(owner, { query: "x", limit: 1 }),
      ).rejects.toThrow("exactly one owner");
      await expect(memory.removeItems(owner, "memory", [])).rejects.toThrow(
        "exactly one owner",
      );
      await expect(save(owner, "a", "b")).rejects.toThrow("exactly one owner");
    }
    expect(() => memory.instanceOwner("")).toThrow("exactly one owner");
    expect(() => memory.spaceOwner("")).toThrow("exactly one owner");
  });

  it("can't be written around: the database refuses a row whose owner isn't its account", async () => {
    await expect(
      postgres.exec(`
        INSERT INTO composio_claw_memory_item
          ("ownerId", "kind", "id", "instanceId", "title", "type", "contentHash", "sizeBytes", "updatedAt")
        VALUES ('bob', 'memory', 'x', 'ann', 't', 'memory', 'x', 1, now())
      `),
    ).rejects.toThrow("owner_check");
  });

  it("loses everything with the account, and with the space", async () => {
    await save(ann, "a", "Ann likes tea");
    await memory.saveDocuments(ann, [file("f", "A file")]);
    await memory.saveDocuments(team, [file("f", "The team's file")]);
    await db.composioClawInstance.delete({ where: { id: "ann" } });
    expect(await db.memoryItem.findMany({ select: { ownerId: true } })).toEqual(
      [{ ownerId: "team" }],
    );
    expect(await db.memoryPassage.count()).toBe(1);
    await db.officeSpace.delete({ where: { id: "team" } });
    expect(await db.memoryItem.count()).toBe(0);
    expect(await db.memoryPassage.count()).toBe(0);
  });

  it("doesn't bring a deleted account back when work finishes late", async () => {
    await db.composioClawInstance.delete({ where: { id: "ann" } });
    await db.officeSpace.delete({ where: { id: "team" } });
    for (const owner of [ann, team]) {
      await expect(save(owner, "a", "late")).rejects.toBeInstanceOf(
        memory.MemoryOwnerGoneError,
      );
      await expect(
        memory.saveDocuments(owner, [file("f", "late")]),
      ).rejects.toBeInstanceOf(memory.MemoryOwnerGoneError);
      expect(await memory.removeItems(owner, "memory", ["a"])).toBe(0);
    }
    expect(await db.memoryItem.count()).toBe(0);
    expect(await db.composioClawInstance.count({ where: { id: "ann" } })).toBe(
      0,
    );
  });
});

describe("saving", () => {
  it("replaces an item in place and leaves an unchanged one alone", async () => {
    const at = new Date("2026-05-01T10:00:00Z");
    const first = {
      ...file("f", "First text", "Plan"),
      url: "https://a.test",
      at,
      metadata: { app: "notion" },
    };
    expect(await memory.saveDocuments(ann, [first])).toEqual([
      { id: "f", saved: true },
    ]);
    const key = {
      ownerId_kind_id: { ownerId: "ann", kind: "document", id: "f" },
    };
    const before = await db.memoryItem.findUniqueOrThrow({ where: key });

    expect(await memory.saveDocuments(ann, [first])).toEqual([
      { id: "f", saved: true, unchanged: true },
    ]);
    expect(await db.memoryItem.findUniqueOrThrow({ where: key })).toEqual(
      before,
    );

    // What isn't given stays: the address, the tags, the date.
    await memory.saveDocuments(ann, [file("f", "Second text", "Plan")]);
    const [after] = await memory.getItems(ann, "document", ["f"]);
    expect(after).toMatchObject({
      text: "Second text",
      url: "https://a.test",
      metadata: { app: "notion" },
      at,
    });
    expect(await find("first")).toEqual([]);
    expect(await find("second")).toEqual(["f"]);

    // The same text in another bucket, or under another name, is a change.
    await save(ann, "m", "Likes tea");
    expect(
      await memory.saveMemoryItem(ann, {
        id: "m",
        text: "Likes tea",
        bucket: "sales",
      }),
    ).toEqual({ id: "m" });
    expect((await memory.getItems(ann, "memory", ["m"]))[0]!.bucket).toBe(
      "sales",
    );
    await memory.saveDocuments(ann, [file("f", "Second text", "Renamed")]);
    expect(await find("renamed")).toEqual(["f"]);
  });

  it("takes a memory's own date, and says when an item last changed", async () => {
    const at = new Date("2024-05-01T10:00:00Z");
    await memory.saveMemoryItem(ann, {
      id: "m",
      text: "Likes tea",
      bucket: "general",
      at,
    });
    await save(ann, "m", "Likes green tea");
    const [item] = await memory.getItems(ann, "memory", ["m"]);
    expect(item!.at).toEqual(at);
    expect(Date.now() - item!.updatedAt.getTime()).toBeLessThan(60_000);
    const [hit] = await memory.searchItems(ann, { query: "tea", limit: 1 });
    expect(hit!.updatedAt).toEqual(item!.updatedAt);

    const since = (changedSince: Date) =>
      memory.memoriesAfter(ann, { limit: 5, changedSince });
    expect(ids(await since(at))).toEqual(["m"]);
    expect(await since(item!.updatedAt)).toEqual([]);
  });

  it("keeps a long document whole, and counts it once", async () => {
    const text = Array.from(
      { length: 2_000 },
      (_, i) => `Line ${i} of the report.`,
    ).join("\n");
    await memory.saveDocuments(ann, [file("f", text)]);
    expect(texts(await memory.getItems(ann, "document", ["f"]))).toEqual([
      text,
    ]);
    expect(await db.memoryPassage.count()).toBeGreaterThan(20);
    // Its name is stored with each passage, so a little more than the text.
    const { items, bytes } = await memory.memoryUsage(ann);
    expect([items, bytes - text.length]).toEqual([
      1,
      await db.memoryPassage.count(),
    ]);
    await memory.saveDocuments(ann, [file("f", "Short now")]);
    expect(await db.memoryPassage.count()).toBe(1);
    expect(await memory.memoryUsage(ann)).toMatchObject({
      items: 1,
      bytes: "Short now".length + "f".length,
    });
  });

  it("stores text no file should have, and cuts what is too long", async () => {
    const [odd, long, empty] = await memory.saveDocuments(ann, [
      {
        ...file("odd", "a\u0000b \ud83e c", "na\u0000me"),
        metadata: { tag: "x\u0000\ud83e" },
      },
      file("long", "x".repeat(memory.MAX_DOCUMENT_CHARS + 1)),
      file("empty", " \u0000\n "),
    ]);
    expect(odd).toEqual({ id: "odd", saved: true });
    expect(long).toEqual({ id: "long", saved: true, clipped: true });
    expect(empty).toMatchObject({
      id: "empty",
      saved: false,
      error: "There is no text in it.",
    });
    await expect(save(ann, "m", "  ")).rejects.toThrow("empty");
    await save(ann, "m", "y".repeat(9_000));
    expect((await memory.getItems(ann, "memory", ["m"]))[0]!.text).toHaveLength(
      memory.MAX_MEMORY_CHARS,
    );
    expect(await db.memoryPassage.count({ where: { itemId: "m" } })).toBe(1);
  });

  const odd = "x\u0000y\ud83e";
  it.each([
    ["id", { id: odd }],
    ["type", { type: odd }],
    ["address", { url: `https://a.test/${odd}` }],
    ["tag", { metadata: { [odd]: odd } }],
    ["date before any calendar", { at: new Date(-9e14) }],
    ["date far ahead", { at: new Date(8e15) }],
    ["date that is none", { at: new Date("nonsense") }],
  ])(
    "saves an item with an odd %s and the ones next to it",
    async (_what, oddly) => {
      const item = { ...file("odd", "Odd but fine"), ...oddly };
      expect(
        await memory.saveDocuments(ann, [file("a", "A"), item, file("b", "B")]),
      ).toEqual([
        { id: "a", saved: true },
        { id: item.id, saved: true },
        { id: "b", saved: true },
      ]);
      const [stored] = await memory.getItems(ann, "document", [item.id]);
      expect(stored!.text).toBe("Odd but fine");
      expect(Date.now() - stored!.at.getTime()).toBeLessThan(60_000);
      expect(await memory.removeItems(ann, "document", [item.id])).toBe(1);
    },
  );

  it.each([
    ["longId", { id: "x".repeat(501) }],
    ["longUrl", { url: `https://a.test/${"x".repeat(2_048)}` }],
    ["longTags", { metadata: { tag: "x".repeat(2_000) } }],
  ] as const)(
    "refuses an item for its %s, and only that one",
    async (why, long) => {
      const item = { ...file("odd", "Odd"), ...long };
      expect(
        await memory.saveDocuments(ann, [file("a", "A"), item, file("b", "B")]),
      ).toEqual([
        { id: "a", saved: true },
        { id: item.id, saved: false, error: memory.LIMIT_MESSAGES[why] },
        { id: "b", saved: true },
      ]);
    },
  );

  it("saves a memory with an odd bucket or chat, and refuses a long id", async () => {
    const note = { id: "m", text: "Likes tea", bucket: "general" };
    await memory.saveMemoryItem(ann, {
      ...note,
      bucket: odd,
      conversationId: odd,
    });
    expect(texts(await memory.getItems(ann, "memory", ["m"]))).toEqual([
      "Likes tea",
    ]);
    await expect(
      memory.saveMemoryItem(ann, { ...note, id: "x".repeat(501) }),
    ).rejects.toThrow(memory.LIMIT_MESSAGES.longId);
  });

  it("is undone with the transaction it is part of", async () => {
    await expect(
      db.$transaction(async (tx) => {
        await memory.saveMemoryItem(
          ann,
          { id: "a", text: "Likes tea", bucket: "general" },
          tx,
        );
        expect(
          texts(await memory.searchItems(ann, { query: "tea", limit: 1 }, tx)),
        ).toEqual(["Likes tea"]);
        throw new Error("the rest failed");
      }),
    ).rejects.toThrow("the rest failed");
    expect(await memory.memoryUsage(ann)).toMatchObject({ items: 0 });
  });

  // PGlite deadlocks when a function reaches for another connection here.
  it("uses only the transaction it is given", async () => {
    await db.$transaction(async (tx) => {
      usage.forgetSiteMemoryBytes();
      await memory.saveMemoryItem(
        ann,
        { id: "a", text: "Likes tea", bucket: "sales" },
        tx,
      );
      await memory.saveDocuments(ann, [file("f", "Tea prices")], tx);
      await memory.moveBucket("ann", "sales", "general", tx);
      await memory.listMemories(
        ann,
        { buckets: ["general"], page: 1, limit: 1 },
        tx,
      );
      await memory.getItems(ann, "memory", ["a"], tx);
      await memory.memoriesAfter(ann, { limit: 1 }, tx);
      await memory.searchItems(
        ann,
        { query: "tea", buckets: ["general"], limit: 5, fill: "recent" },
        tx,
      );
      await memory.recallMemories(
        ann,
        { query: "tea", buckets: ["general"], maxItems: 5, maxChars: 4 },
        tx,
      );
      await memory.memoryUsage(ann, tx);
      expect(await memory.removeItems(ann, "memory", ["a"], tx)).toBe(1);
    });
  }, 10_000);

  // PGlite runs transactions one at a time, so it can't show two of them
  // meeting. What keeps them apart is that the lock comes before any reading.
  it("locks the owner before it reads anything", async () => {
    const writes = [
      (tx: MemoryClient) =>
        memory.saveMemoryItem(
          ann,
          { id: "a", text: "x", bucket: "general" },
          tx,
        ),
      (tx: MemoryClient) => memory.saveDocuments(ann, [file("f", "x")], tx),
      (tx: MemoryClient) => memory.removeItems(ann, "memory", ["a"], tx),
      (tx: MemoryClient) => memory.moveBucket("ann", "a", "b", tx),
    ];
    await usage.siteMemoryBytes();
    for (const write of writes) {
      const calls: string[] = [];
      await db.$transaction(async (tx) => {
        const watched = new Proxy(tx, {
          get(target, name: keyof MemoryClient) {
            if (name === "$executeRaw") {
              return (sql: TemplateStringsArray, ...values: string[]) => {
                calls.push(sql.join("?"));
                return target.$executeRaw(sql, ...values);
              };
            }
            calls.push(String(name));
            return target[name];
          },
        });
        await write(watched);
      });
      expect(calls[0]).toContain("pg_advisory_xact_lock");
      expect(calls[1]).toContain("FOR KEY SHARE");
    }
  });
});

describe("limits", () => {
  it("holds the number of items when twenty saves arrive at once", async () => {
    await fill(false, memory.OWNER_LIMIT_ITEMS - 8, 1);
    const saves = await Promise.allSettled(
      Array.from({ length: 20 }, (_, i) => save(ann, `new${i}`, `Fact ${i}`)),
    );
    const refused = saves.flatMap((s) =>
      s.status === "rejected" ? [s.reason as Error] : [],
    );
    expect(refused).toHaveLength(12);
    for (const error of refused) {
      expect(error).toBeInstanceOf(memory.MemoryLimitError);
      expect(error.message).toBe(memory.LIMIT_MESSAGES.ownerItems);
    }
    expect((await memory.memoryUsage(ann)).items).toBe(
      memory.OWNER_LIMIT_ITEMS,
    );
    // Somebody else isn't affected, and an existing item can still change.
    await save(bob, "b", "Fact");
    await memory.saveDocuments(ann, [file("old1", "Changed")]);
  });

  it("holds the amount of text when twenty files arrive at once", async () => {
    const text = "x".repeat(100_000);
    await memory.saveDocuments(ann, [file("new0", text)]);
    const { bytes } = await memory.memoryUsage(ann);
    await memory.removeItems(ann, "document", ["new0"]);
    await fill(false, 1, memory.OWNER_LIMIT_BYTES - 5 * bytes);
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        memory.saveDocuments(ann, [
          file(`new${i}`, text, "new0"),
          file(`tiny${i}`, ""),
        ]),
      ),
    );
    expect(results.filter(([big]) => big!.saved)).toHaveLength(5);
    expect(results.find(([big]) => !big!.saved)![0]!.error).toBe(
      memory.LIMIT_MESSAGES.ownerBytes,
    );
    expect((await memory.memoryUsage(ann)).bytes).toBe(
      memory.OWNER_LIMIT_BYTES,
    );
    await expect(save(ann, "m", "One more")).rejects.toBeInstanceOf(
      memory.MemoryLimitError,
    );
    // Making something smaller always works, and makes room.
    expect(await memory.saveDocuments(ann, [file("new0", "y")])).toMatchObject([
      { id: "new0" },
    ]);
  });

  it("drops the oldest of what feeds wrote, and nothing a person saved", async () => {
    await save(ann, "mine", "Saved by hand");
    await fill(true, memory.AUTO_LIMIT_ITEMS, 1);
    const auto = (id: string, at?: Date) => ({
      ...file(id, `News ${id}`),
      auto: true,
      ...(at ? { at } : {}),
    });
    expect(await memory.saveDocuments(ann, [auto("n1"), auto("n2")])).toEqual([
      { id: "n1", saved: true },
      { id: "n2", saved: true },
    ]);
    expect(
      ids(await memory.getItems(ann, "document", ["old1", "old2", "old3"])),
    ).toEqual(["old3"]);
    const after = await memory.memoryUsage(ann);
    expect(after.items).toBe(1);
    expect(after.auto.items).toBe(memory.AUTO_LIMIT_ITEMS);

    const [late] = await memory.saveDocuments(ann, [
      auto("n0", new Date("2019-01-01")),
    ]);
    expect(late).toEqual({
      id: "n0",
      saved: false,
      error: memory.LIMIT_MESSAGES.autoOld,
    });

    await db.memoryItem.updateMany({
      where: { id: "old3" },
      data: { sizeBytes: memory.AUTO_LIMIT_BYTES },
    });
    await memory.saveDocuments(ann, [auto("n3")]);
    expect(await memory.getItems(ann, "document", ["old3"])).toEqual([]);
    expect(ids(await memory.getItems(ann, "document", ["n3"]))).toEqual(["n3"]);
  });

  it("refuses files on a full site, but not a memory", async () => {
    await memory.saveDocuments(ann, [file("f", "A file")]);
    Object.assign(env, { MEMORY_SITE_LIMIT_MB: 0 });
    const refused = { saved: false, error: memory.LIMIT_MESSAGES.site };
    expect(
      await memory.saveDocuments(ann, [
        file("g", "Another"),
        { ...file("h", "News"), auto: true },
        file("f", "File"),
      ]),
    ).toEqual([
      { id: "g", ...refused },
      { id: "h", ...refused },
      { id: "f", saved: true },
    ]);
    await save(ann, "m", "Likes tea");
    expect(await memory.memoryUsage(ann)).toMatchObject({ items: 2 });
  });

  it("refuses memories too, further on", async () => {
    await save(ann, "m", "Likes tea in the morning");
    // As if that much more was stored.
    Object.assign(env, { MEMORY_SITE_LIMIT_MB: -SITE_MARGIN_MB });
    const refused = save(ann, "n", "Likes coffee");
    await expect(refused).rejects.toBeInstanceOf(memory.MemoryLimitError);
    await expect(refused).rejects.toThrow(memory.LIMIT_MESSAGES.siteFull);
    // Less is always allowed, and so is nothing at all.
    await save(ann, "m", "Likes tea");
    expect(await memory.removeItems(ann, "memory", ["m"])).toBe(1);
  });

  it("has room on the site again once enough was deleted", async () => {
    const limit = (await usage.siteMemoryBytes()) + 2 * MB;
    Object.assign(env, { MEMORY_SITE_LIMIT_MB: limit / MB });
    const text = "The meeting about the budget was moved again. ".repeat(2_000);
    const files = Array.from({ length: 40 }, (_, i) => `f${i}`);
    const answers: boolean[] = [];
    for (const id of files) {
      usage.forgetSiteMemoryBytes();
      const [answer] = await memory.saveDocuments(ann, [file(id, text)]);
      answers.push(answer!.saved);
    }
    const saved = files.filter((_, i) => answers[i]);
    expect(saved.length).toBeGreaterThan(5);
    expect(saved.length).toBeLessThan(files.length);

    // Not the last one: Postgres gives back what is free at the end of a table.
    await memory.removeItems(ann, "document", saved.slice(0, -1));
    await postgres.exec("VACUUM composio_claw_memory_item");
    await postgres.exec("VACUUM composio_claw_memory_passage");
    const [size] = (await postgres.exec(`
      SELECT (
        pg_total_relation_size('composio_claw_memory_item')
        + pg_total_relation_size('composio_claw_memory_passage')
      )::int AS bytes
    `)) as { rows: { bytes: number }[] }[];
    expect(size!.rows[0]!.bytes).toBeGreaterThan(limit);

    usage.forgetSiteMemoryBytes();
    expect(await memory.saveDocuments(bob, [file("f", "Text")])).toEqual([
      { id: "f", saved: true },
    ]);
  });

  it("counts what is stored for searching as well as the text", async () => {
    const text = "黒猫と東京に住んでいる";
    await save(ann, "m", text);
    const [passage] = await db.memoryPassage.findMany();
    expect((await memory.memoryUsage(ann)).bytes).toBe(
      Buffer.byteLength(text + passage!.searchText!),
    );
  });
});

describe("forgetting", () => {
  const waiting = async () => {
    const rows = await db.memoryIndexRemoval.findMany({
      orderBy: { itemId: "asc" },
    });
    return rows.map((row) => row.itemId);
  };

  it("removes the item, its text and the row it was copied from", async () => {
    await postgres.exec(`
      INSERT INTO composio_claw_memory (id, "instanceId", content, embedding)
      SELECT id, owner, 'Likes tea', array_fill(0, ARRAY[1024])::vector
      FROM (VALUES ('old1', 'ann'), ('old2', 'bob')) v(id, owner)
    `);
    await save(ann, "mem_old1", "Likes tea");
    expect(
      await memory.removeItems(ann, "memory", [
        "mem_old1",
        "mem_old2",
        "nothing",
      ]),
    ).toBe(1);
    expect(await memory.removeItems(ann, "memory", ["mem_old1"])).toBe(0);
    expect(await db.memoryPassage.count()).toBe(0);
    expect(await db.memory.findMany({ select: { id: true } })).toEqual([
      { id: "old2" },
    ]);
  });

  it("lists what still has to go from the person's own HydraDB", async () => {
    await memory.saveDocuments(ann, [
      file("copied", "A"),
      file("not-copied", "B"),
      { ...file("feed", "C"), auto: true },
    ]);
    await db.memoryItem.updateMany({
      where: { id: { in: ["copied", "feed"] } },
      data: { indexedAt: new Date() },
    });
    await memory.removeItems(ann, "document", ["copied", "not-copied"]);
    await fill(true, memory.AUTO_LIMIT_ITEMS, 1);
    await db.memoryItem.updateMany({
      where: { id: "feed" },
      data: { createdAt: new Date("2000-01-01") },
    });
    await memory.saveDocuments(ann, [{ ...file("new", "D"), auto: true }]);
    expect(await waiting()).toEqual(["copied", "feed"]);
    // Saved again, its new text replaces the copy; forgotten before that, the
    // copy still has to go.
    await memory.saveDocuments(ann, [file("copied", "A")]);
    expect(await waiting()).toEqual(["feed"]);
    await memory.removeItems(ann, "document", ["copied"]);
    expect(await waiting()).toEqual(["copied", "feed"]);
  });

  it("keeps the list when a feed sends what was dropped once more", async () => {
    const news = ["n1", "n2"].map((id) => ({
      ...file(id, `News ${id}`),
      auto: true,
      at: new Date("2000-01-01"),
    }));
    await memory.saveDocuments(ann, news);
    await db.memoryItem.updateMany({ data: { indexedAt: new Date() } });
    await fill(true, memory.AUTO_LIMIT_ITEMS, 1);
    await memory.saveDocuments(ann, [{ ...file("new", "D"), auto: true }]);
    expect(await waiting()).toEqual(["n1", "n2"]);
    const again = await memory.saveDocuments(ann, news);
    expect(again.map((answer) => answer.saved)).toEqual([false, false]);
    expect(await waiting()).toEqual(["n1", "n2"]);
  });

  it("lists a copy that was finished while the item was being forgotten", async () => {
    await memory.saveDocuments(ann, [file("f", "A")]);
    await db.$transaction(async (tx) => {
      const late = new Proxy(tx, {
        get(target, name: keyof MemoryClient) {
          if (name !== "$queryRaw") return target[name];
          return async (sql: TemplateStringsArray, ...values: string[]) => {
            if (sql.join("").includes("DELETE FROM composio_claw_memory_item"))
              await target.$executeRaw`
                UPDATE composio_claw_memory_item SET "indexedAt" = now()
              `;
            return target.$queryRaw(sql, ...values);
          };
        },
      });
      await memory.removeItems(ann, "document", ["f"], late);
    });
    expect(await waiting()).toEqual(["f"]);
  });
});

describe("buckets", () => {
  beforeEach(async () => {
    await db.memoryBucket.createMany({
      data: ["general", "sales"].map((slug) => ({
        instanceId: "ann",
        slug,
        label: slug,
      })),
    });
    await save(ann, "g", "Tea in general", "general");
    await save(ann, "s", "Tea for sales", "sales");
    await save(ann, "lost", "Tea of a deleted bucket", "gone");
  });

  it("shows a memory whose bucket is gone under General, everywhere", async () => {
    const list = await memory.listMemories(ann, {
      buckets: ["general"],
      page: 1,
      limit: 10,
    });
    expect(list.items.map((i) => [i.id, i.bucket])).toEqual([
      ["lost", "general"],
      ["g", "general"],
    ]);
    const search = (buckets: string[]) =>
      memory.searchItems(ann, { query: "tea", buckets, limit: 10 });
    expect(ids(await search(["general"])).sort()).toEqual(["g", "lost"]);
    expect(ids(await search(["sales"]))).toEqual(["s"]);
    const recall = await memory.recallMemories(ann, {
      query: "tea",
      buckets: ["sales"],
      maxItems: 5,
      maxChars: 100,
    });
    expect(ids(recall.memories)).toEqual(["s"]);
  });

  it("moves a deleted bucket's memories", async () => {
    expect(
      await db.$transaction((tx) =>
        memory.moveBucket("ann", "sales", "general", tx),
      ),
    ).toBe(1);
    const list = await memory.listMemories(ann, {
      buckets: ["sales"],
      page: 1,
      limit: 10,
    });
    expect(list).toEqual({ items: [], hasNext: false, total: 0 });
  });

  it("pages newest first", async () => {
    const page = (n: number) => memory.listMemories(ann, { page: n, limit: 2 });
    const [one, two] = [await page(1), await page(2)];
    expect([ids(one.items), one.hasNext, one.total]).toEqual([
      ["lost", "s"],
      true,
      3,
    ]);
    expect([ids(two.items), two.hasNext, two.total]).toEqual([["g"], false, 3]);
  });
});

describe("search", () => {
  it("finds words however they are written", async () => {
    await memory.saveDocuments(ann, [
      file("cafe", "Rendez-vous au Café Été à midi"),
      file("slash", "The deal with acme/globex is signed"),
      file("mail", "From: Ann Lee <ann.lee@initech.com>"),
      file("hyphen", "Our covid-19 follow-up is on 2026-03-14"),
      file("dogs", "Two dogs were running in the park"),
      file("tower", "昨日、東京タワーに行きました。黒猫を見た"),
      file("thai", "ฉ\u0e31นชอบก\u0e34นข\u0e49าวผ\u0e31ด"),
      file("korean", "서울에서 만났어요"),
      file("named", "Rows of numbers", "Budget_Q3.xlsx"),
    ]);
    const cases: [string, string[]][] = [
      ["cafe ete", ["cafe"]],
      ["CAFÉ", ["cafe"]],
      ["globex", ["slash"]],
      ["acme/globex", ["slash"]],
      ["initech", ["mail"]],
      ["ann.lee@initech.com", ["mail"]],
      ["followup covid", ["hyphen"]],
      ["follow-up", ["hyphen"]],
      ["2026-03-14", ["hyphen"]],
      ["does the dog run?", ["dogs"]],
      ["東京", ["tower"]],
      ["東京タワーはいつ", ["tower"]],
      ["猫", ["tower"]],
      ["ข\u0e49าว", ["thai"]],
      ["서울", ["korean"]],
      ["budget", ["named"]],
      ["xylophone", []],
    ];
    for (const [query, expected] of cases) {
      expect([query, await find(query)]).toEqual([query, expected]);
    }
  });

  it("answers a question of only small words with nothing, or the newest", async () => {
    await save(ann, "a", "Likes tea");
    await save(ann, "b", "Likes coffee");
    for (const query of ["who is he", "", "?!", "what about it"]) {
      expect(await find(query)).toEqual([]);
      const filled = await memory.searchItems(ann, {
        query,
        limit: 1,
        fill: "recent",
      });
      expect(filled).toMatchObject([
        { id: "b", relevance: 0, text: "Likes coffee" },
      ]);
    }
  });

  it("puts the best first and fills up with the newest, each once", async () => {
    await save(ann, "both", "The dog Biscuit has a vet in Lisbon");
    await save(ann, "one", "A dog sleeps");
    await save(ann, "none", "Likes tea");
    const query = "which vet does the dog Biscuit see";
    const hits = await memory.searchItems(ann, { query, limit: 10 });
    expect(ids(hits)).toEqual(["both", "one"]);
    expect(hits[0]!.relevance).toBeGreaterThan(hits[1]!.relevance * 2);
    expect(hits[0]!.relevance).toBeLessThanOrEqual(1);
    expect(hits[1]!.relevance).toBeGreaterThan(0);
    expect(
      ids(await memory.searchItems(ann, { query, limit: 10, fill: "recent" })),
    ).toEqual(["both", "one", "none"]);
  });

  it("lets a rare word beat a common one", async () => {
    await memory.saveDocuments(
      ann,
      Array.from({ length: 200 }, (_, i) =>
        file(`p${i}`, `Project project project number ${i}`),
      ),
    );
    await memory.saveDocuments(ann, [
      {
        ...file("globex", "Globex called about the invoice"),
        at: new Date("2020-01-01"),
      },
    ]);
    expect((await find("the globex project"))[0]).toBe("globex");
  });

  it("scores the same whatever the filter, so lists can be merged", async () => {
    await save(ann, "g", "The dog Biscuit", "general");
    await save(ann, "s", "A dog for sales", "sales");
    const search = (buckets?: string[]) =>
      memory.searchItems(ann, {
        query: "dog biscuit",
        kind: "memory",
        limit: 5,
        ...(buckets ? { buckets } : {}),
      });
    const all = new Map((await search()).map((h) => [h.id, h.relevance]));
    expect((await search(["sales"]))[0]!.relevance).toBe(all.get("s"));
    expect((await search(["general"]))[0]!.relevance).toBe(all.get("g"));
  });

  it("filters by kind, type and tags", async () => {
    await save(ann, "m", "Tea as a memory");
    await memory.saveDocuments(ann, [
      { ...file("f", "Tea as a file"), metadata: { app: "notion", by: "ann" } },
      { ...file("w", "Tea as a page"), type: "webpage" },
    ]);
    const search = async (
      options: Partial<Parameters<typeof memory.searchItems>[1]>,
    ) =>
      ids(
        await memory.searchItems(ann, {
          query: "tea",
          limit: 10,
          fill: "recent",
          ...options,
        }),
      ).sort();
    expect(await search({})).toEqual(["f", "m", "w"]);
    expect(await search({ kind: "memory" })).toEqual(["m"]);
    expect(await search({ kind: "document" })).toEqual(["f", "w"]);
    expect(await search({ types: ["webpage"] })).toEqual(["w"]);
    expect(await search({ metadata: { app: "notion" } })).toEqual(["f"]);
    expect(await search({ metadata: { app: "slack" } })).toEqual([]);
  });

  it("answers with one hit per document and its best passages", async () => {
    const filler = (n: number) => `Nothing to see in part ${n}. `.repeat(55);
    const text = [
      filler(1),
      "The lease ends in March. " + filler(2),
      filler(3),
      "The lease allows cats. " + filler(4),
    ].join("\n\n");
    await memory.saveDocuments(ann, [file("f", text)]);
    const search = (passages?: number) =>
      memory.searchItems(ann, {
        query: "lease cats",
        limit: 10,
        ...(passages ? { passages } : {}),
      });
    const [hit, ...rest] = await search();
    expect(rest).toEqual([]);
    expect(hit!.text).toContain("allows cats");
    expect(hit!.text).not.toContain("ends in March");
    const [more] = await search(2);
    expect(more!.text.indexOf("allows cats")).toBeLessThan(
      more!.text.indexOf("ends in March"),
    );
  });

  it("uses the index, for its own owner only", async () => {
    const { searchSql } = await import("./search-sql");
    const { Prisma } = await import("~/generated/prisma/client");
    const sql = searchSql({
      ownerId: "ann",
      kinds: ["memory", "document"],
      query: "tea",
      filter: Prisma.sql`TRUE`,
      candidates: 10,
      passages: 1,
      limit: 10,
    });
    const plan = await db.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL enable_seqscan = off`;
      return JSON.stringify(await tx.$queryRaw(Prisma.sql`EXPLAIN ${sql}`));
    });
    expect(plan).toMatch(
      /Index Scan on composio_claw_memory_passage_words_idx/,
    );
    expect(plan).toMatch(/Index Cond: \(\(\(array_to_tsvector/);
  });
});

describe("recallMemories", () => {
  const recall = (query: string, maxChars: number, maxItems = 50) =>
    memory.recallMemories(ann, {
      query,
      buckets: ["general"],
      maxItems,
      maxChars,
    });

  it("gives everything, newest first, when it fits", async () => {
    expect(await recall("tea", 100)).toEqual({ memories: [], complete: true });
    await save(ann, "a", "Likes tea");
    await save(ann, "b", "Vive à Orléans");
    await save(ann, "c", "東京に住んでいる");
    const all = await recall("completely unrelated", 31, 1);
    expect(ids(all.memories)).toEqual(["c", "b", "a"]);
    expect(all.complete).toBe(true);
    expect((await recall("tea", 30)).complete).toBe(false);
  });

  it("gives the best and then the newest, within the limits, when it doesn't", async () => {
    await save(ann, "dog", "The dog Biscuit has a vet in Lisbon");
    for (let i = 0; i < 40; i++)
      await save(ann, `n${i}`, `Note ${i} ${"about work ".repeat(i % 7)}`);
    await save(ann, "dog-again", "the dog Biscuit has a VET in Lisbon");
    const some = await recall("where is Biscuit's vet?", 400);
    expect(some.complete).toBe(false);
    expect(some.memories[0]!.text).toMatch(/Biscuit/);
    expect(
      some.memories.filter((m) => m.text.includes("Biscuit")),
    ).toHaveLength(1);
    expect(ids(some.memories)).toContain("n39");
    expect(texts(some.memories).join("").length).toBeLessThanOrEqual(400);
    expect(
      (await recall("where is Biscuit's vet?", 400, 3)).memories,
    ).toHaveLength(3);
  });

  it("cuts the best match rather than leave it out", async () => {
    await save(ann, "long", `Biscuit ${"the dog ".repeat(200)}`);
    const { memories } = await recall("Biscuit", 100);
    expect(memories).toHaveLength(1);
    expect(memories[0]!.text).toMatch(/^Biscuit the dog .*…$/);
    expect(memories[0]!.text.length).toBeLessThanOrEqual(100);
  });
});
