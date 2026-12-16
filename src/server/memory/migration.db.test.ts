// What the built-in memory migrations do to a database that is in use.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type * as Db from "~/server/clients/db";
import type * as Memory from "./index";
import {
  migrationNames,
  migrationSql,
  startPostgres,
  type TestPostgres,
} from "../../../tests/db/postgres";

const FIRST = "20261216090000_builtin_memory";

let postgres: TestPostgres;
let memory: typeof Memory;
let db: typeof Db.db;

const ann = { instanceId: "ann" };
const LONG = `${"word ".repeat(1_599)}${"🦞".repeat(10)}`;

beforeAll(async () => {
  postgres = await startPostgres({ before: FIRST });
  await postgres.exec(`
    INSERT INTO "user" (id, name, email, "updatedAt")
    VALUES ('ann', 'Ann', 'ann@example.com', now()), ('moved', 'Bob', 'bob@example.com', now());
    INSERT INTO composio_claw_instance (id, "userId", "updatedAt", "hydraMemoryMigratedAt")
    VALUES ('ann', 'ann', now(), NULL), ('moved', 'moved', now(), now());
    INSERT INTO composio_claw_memory (id, "instanceId", content, category, "createdAt", embedding)
    SELECT id, owner, content, category, '2026-01-02 03:04:05', array_fill(0, ARRAY[1024])::vector
    FROM (VALUES
      ('plain', 'ann', E'  Likes\\n tea. ', 'sales'),
      ('accent', 'ann', 'Vive à Orléans', 'general'),
      ('japan', 'ann', '黒猫と東京に住んでいる', 'general'),
      ('empty', 'ann', '', 'general'),
      ('blank', 'ann', E' \\n\\t ', 'general'),
      ('arabic', 'ann', 'موعدي في المستشفى الجديدة', 'general'),
      ('names', 'ann', 'Will has the on-site AT&T e-mail, don''t ask IT', 'general'),
      ('long', 'ann', '${LONG}', 'general'),
      ('forgotten', 'moved', 'Moved to HydraDB and forgotten there', 'general')
    ) v(id, owner, content, category);
  `);
  for (const name of migrationNames()) {
    if (name >= FIRST) await postgres.exec(migrationSql(name));
  }
  process.env.DATABASE_URL = postgres.url;
  ({ db } = await import("~/server/clients/db"));
  memory = await import("./index");
}, 60_000);

afterAll(async () => {
  await db.$disconnect();
  await postgres.close();
});

describe("the old memories", () => {
  it("are copied for accounts that never moved to HydraDB, and only those", async () => {
    const rows = await db.memoryItem.findMany({ orderBy: { id: "asc" } });
    expect(rows.map((r) => `${r.ownerId} ${r.id}`)).toEqual([
      "ann mem_accent",
      "ann mem_arabic",
      "ann mem_japan",
      "ann mem_long",
      "ann mem_names",
      "ann mem_plain",
    ]);
    expect(await db.memory.count()).toBe(9);
  });

  it("keep their text, bucket and date", async () => {
    const [plain] = await memory.getItems(ann, "memory", ["mem_plain"]);
    expect(plain).toEqual({
      id: "mem_plain",
      kind: "memory",
      title: "Likes tea.",
      type: "memory",
      url: null,
      bucket: "sales",
      metadata: {},
      conversationId: null,
      at: new Date("2026-01-02T03:04:05Z"),
      updatedAt: expect.any(Date) as Date,
      text: "Likes\n tea.",
    });
  });

  it("are cut at 8,000 characters", async () => {
    const [long] = await memory.getItems(ann, "memory", ["mem_long"]);
    expect([...long!.text]).toHaveLength(memory.MAX_MEMORY_CHARS);
    expect(LONG.startsWith(long!.text)).toBe(true);
  });

  it("look to the app as if it had saved them", async () => {
    for (const { id, text, bucket } of await memory.memoriesAfter(ann, {
      limit: 10,
    })) {
      // The database counts characters, the app half-emoji: cut differently.
      if (id === "mem_long") continue;
      expect(
        await memory.saveMemoryItem(ann, { id, text, bucket: bucket! }),
      ).toEqual({
        id,
        unchanged: true,
      });
    }
  });

  it.each([
    ["orleans", "mem_accent"],
    ["Orléans", "mem_accent"],
    ["東京", "mem_japan"],
    ["猫", "mem_japan"],
    ["teas", "mem_plain"],
    ["مستشفى", "mem_arabic"],
    ["email", "mem_names"],
    ["who is Will?", "mem_names"],
  ])("are found by %s", async (query, id) => {
    const hits = await memory.searchItems(ann, { query, limit: 5 });
    expect(hits.map((h) => h.id)).toEqual([id]);
  });

  it("are indexed under every word the app would index, and counted", async () => {
    const rows = () =>
      db.memoryPassage.findMany({
        where: { ownerId: "ann", itemId: { not: "mem_long" } },
        include: { item: { select: { sizeBytes: true } } },
        orderBy: { itemId: "asc" },
      });
    const words = (text: string | null) => text?.split(" ") ?? [];
    const copied = await rows();
    const items = await memory.memoriesAfter(ann, { limit: 10 });
    for (const { id, text, bucket } of items) {
      await memory.removeItems(ann, "memory", [id]);
      await memory.saveMemoryItem(ann, { id, text, bucket: bucket! });
    }
    const saved = await rows();
    expect(copied).toHaveLength(5);
    for (const [i, row] of copied.entries()) {
      expect(words(row.searchText)).toEqual(
        expect.arrayContaining(words(saved[i]!.searchText)),
      );
      expect(words(row.extraWords).sort()).toEqual(
        words(saved[i]!.extraWords).sort(),
      );
      const stored = [row.text, row.searchText, row.extraWords].join("");
      expect(row.item.sizeBytes).toBe(Buffer.byteLength(stored));
    }
  });
});

describe("the version of the app that is live while it runs", () => {
  it("can still write to the tables that changed", async () => {
    await postgres.exec(`
      INSERT INTO "user" (id, name, email, "updatedAt") VALUES ('new', 'New', 'new@example.com', now());
      INSERT INTO composio_claw_instance (id, "userId", "updatedAt") VALUES ('new', 'new', now());
      INSERT INTO composio_claw_message (id, "instanceId", role, content) VALUES ('m', 'new', 'user', '[]');
      INSERT INTO office_space (id, name, "ownerUserId", "updatedAt") VALUES ('s', 'Team', 'new', now());
      INSERT INTO office_space_invite (id, "spaceId", email, "codeHash", "codeHint", "invitedBy", "expiresAt")
      VALUES ('i', 's', 'x@example.com', 'hash', 'hint', 'new', now());
    `);
    expect(
      await db.message.findUnique({
        where: { id: "m" },
        select: { memoryOff: true },
      }),
    ).toEqual({ memoryOff: false });
    expect(
      await db.officeSpaceInvite.findUnique({
        where: { id: "i" },
        select: { maxUses: true, useCount: true },
      }),
    ).toEqual({ maxUses: null, useCount: 0 });
    await db.composioClawInstance.delete({ where: { id: "new" } });
  });
});

describe("each migration", () => {
  it("keeps at most one table that is in use from being written to", async () => {
    const live = await startPostgres({ before: FIRST });
    const rowsOf = async (sql: string) =>
      (await live.exec(sql)).at(-1) as { rows: { name: string }[] };
    const { rows: inUse } = await rowsOf(
      "SELECT relname AS name FROM pg_class WHERE relkind = 'r'",
    );
    const tables = new Set(inUse.map((row) => row.name));
    for (const name of migrationNames()) {
      if (name < FIRST) continue;
      await live.exec(`BEGIN; ${migrationSql(name)}`);
      const { rows } = await rowsOf(`
        SELECT DISTINCT relation::regclass::text AS name FROM pg_locks
        WHERE locktype = 'relation' AND mode IN
          ('ShareLock', 'ShareRowExclusiveLock', 'ExclusiveLock', 'AccessExclusiveLock')
      `);
      const held = rows.filter((row) =>
        tables.has(row.name.replaceAll('"', "")),
      );
      expect([name, held.length <= 1, held]).toEqual([name, true, held]);
      await live.exec("COMMIT");
    }
    await live.close();
  }, 60_000);
});
