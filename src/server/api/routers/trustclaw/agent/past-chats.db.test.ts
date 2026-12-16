// Finding past chats in the messages, against a real Postgres.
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
} from "../../../../../../tests/db/postgres";
import type * as Db from "~/server/clients/db";
import type * as PastChats from "./past-chats";

// On a busy machine the first queries take seconds.
vi.setConfig({ testTimeout: 30_000 });

let postgres: TestPostgres;
let db: typeof Db.db;
let searchPastChats: typeof PastChats.searchPastChats;

beforeAll(async () => {
  postgres = await startPostgres();
  process.env.DATABASE_URL = postgres.url;
  ({ db } = await import("~/server/clients/db"));
  ({ searchPastChats } = await import("./past-chats"));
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
        id: `user-${id}`,
        name: id,
        email: `${id}@example.com`,
        instances: { create: [{ id }] },
      },
    });
  }
});

let clock = Date.UTC(2026, 9, 1, 12, 0);
const next = () => new Date((clock += 60_000));

function chat(
  id: string,
  data: {
    title?: string;
    deletedAt?: Date;
    threadParentId?: string;
    instanceId?: string;
  } = {},
) {
  return db.conversation.create({
    data: { id, instanceId: "ann", title: id, ...data },
  });
}

type Row = Partial<Parameters<typeof db.message.create>[0]["data"]>;

// One turn: what was asked, and the reply (after a tool's result).
async function turn(
  conversationId: string,
  asked: string,
  answered: string,
  data: Row & { instanceId?: string } = {},
) {
  const row = { instanceId: "ann", conversationId, ...data };
  await db.message.create({
    data: {
      ...row,
      role: "user",
      content: [{ type: "text", text: asked }],
      createdAt: next(),
    } as never,
  });
  const reply = await db.message.create({
    data: {
      ...row,
      role: "assistant",
      content: [
        {
          type: "dynamic-tool",
          toolName: "GMAIL_FETCH",
          input: { query: "flamingo" },
          output: { type: "text", text: "flamingo in an email" },
        },
        { type: "text", text: answered },
      ],
      createdAt: next(),
    } as never,
  });
  return reply.id;
}

const find = async (query: string, instanceId = "ann") =>
  (await searchPastChats(instanceId, { query, limit: 8 })).map((t) => t.id);

describe("searchPastChats", () => {
  it("finds a turn by its question, its answer or both, best first", async () => {
    await chat("Pricing");
    await chat("Trips");
    const price = await turn(
      "Pricing",
      "What should the starter plan cost?",
      "We settled on 49 euros a month.",
    );
    const trip = await turn(
      "Trips",
      "Plan a weekend in Lisbon",
      "Fly on Friday, stay in Alfama.",
    );

    expect(await find("starter plan")).toEqual([price, trip]);
    expect(await find("49 euros")).toEqual([price]);
    expect(await find("lisbon alfama")).toEqual([trip]);
    expect(await find("zeppelin")).toEqual([]);
    expect(await find("the of and")).toEqual([]);
    expect(await find("")).toEqual([]);

    const [hit] = await searchPastChats("ann", {
      query: "how much is the starter plan, 49 euros?",
      limit: 1,
    });
    expect(hit).toMatchObject({
      id: price,
      conversationId: "Pricing",
      text: "User: What should the starter plan cost?\n\nAssistant: We settled on 49 euros a month.",
    });
    expect(hit!.title).toMatch(/^Pricing \(2026-10-01 \d\d:\d\d UTC\)$/);
    expect(hit!.relevance).toBeGreaterThan(0);
    expect(hit!.relevance).toBeLessThanOrEqual(1);
  });

  it("reads only text, not what a tool returned", async () => {
    await chat("Mail");
    await turn("Mail", "Any news?", "Nothing new.");
    expect(await find("flamingo")).toEqual([]);
  });

  it("never finds another person's chats", async () => {
    await chat("Pricing");
    await turn("Pricing", "The starter plan?", "49 euros.");
    await chat("Bob's", { instanceId: "bob" });
    const bobs = await turn("Bob's", "The starter plan?", "12 euros.", {
      instanceId: "bob",
    });
    expect(await find("starter plan", "bob")).toEqual([bobs]);
    // An id that tries to be more than a word of the search.
    expect(await find("starter plan", "x' | 'ann")).toEqual([]);
  });

  it("leaves out hidden turns, and those with memory turned off", async () => {
    await chat("Private");
    await turn("Private", "The merger with Globex", "Noted.", {
      messageType: "hidden",
    });
    await turn("Private", "The merger with Globex", "Noted.", {
      memoryOff: true,
    });
    // From before messages were marked.
    await turn(
      "Private",
      "Answer without memory: what about the merger with Globex?",
      "It closes in May.",
    );
    expect(await find("merger globex")).toEqual([]);
  });

  it("leaves out deleted agents and the threads that hang off them", async () => {
    await chat("Scout", { deletedAt: new Date() });
    await chat("Thread", { threadParentId: "Scout" });
    await turn("Scout", "Who leads Initech?", "Bill Lumbergh.");
    await turn("Thread", "Who leads Initech?", "Bill Lumbergh.");
    expect(await find("initech")).toEqual([]);

    await db.conversation.update({
      where: { id: "Scout" },
      data: { deletedAt: null },
    });
    expect(await find("initech")).toHaveLength(2);
  });

  it("leaves out what the agent has in front of it, not what came before", async () => {
    await chat("Long");
    const old = await turn("Long", "Our office in Utrecht", "Good to know.");
    const since = new Date(clock + 1);
    await turn("Long", "Is Utrecht far?", "An hour.");
    const hits = await searchPastChats("ann", {
      query: "utrecht",
      limit: 8,
      seen: { conversationId: "Long", since },
    });
    expect(hits.map((hit) => hit.id)).toEqual([old]);
  });

  it("gives the part of a long reply that answers", async () => {
    await chat("Report");
    const filler = "Nothing of note happened here today. ".repeat(200);
    await turn(
      "Report",
      "Write the report",
      `${filler}The warehouse in Rotterdam burned down. ${filler}`,
    );
    const [hit] = await searchPastChats("ann", {
      query: "rotterdam warehouse",
      limit: 1,
    });
    expect(hit!.text).toContain("The warehouse in Rotterdam burned down.");
    expect(hit!.text.length).toBeLessThan(2_000);
  });

  it("doesn't let one long chat take every place", async () => {
    await chat("Busy");
    await chat("Other");
    for (let i = 0; i < 12; i++) {
      await turn("Busy", `Invoice ${i}`, "The invoice is paid.");
    }
    const other = await turn("Other", "About the old invoice", "Still open.");
    const found = await find("invoice");
    expect(found).toContain(other);
    expect(found.length).toBeLessThanOrEqual(4);
  });

  it("folds messages the way questions are folded", async () => {
    await chat("Words");
    const words: [string, string][] = [
      ["Wir treffen uns im Café an der Straße", "cafe strasse"],
      ["Mein Bruder wohnt in Łódź", "lodz"],
      ["Søren bought a smørrebrød", "smorrebrod"],
      ["The e-mail is on acme.com/pricing", "acme pricing"],
      ["我最喜欢吃苹果派", "苹果"],
      ["東京タワーに行きました", "東京"],
      ["오늘 커피를 마셨다", "커피"],
      ["ผมชอบก\u0e34นข\u0e49าวผ\u0e31ด", "ข\u0e49าวผ\u0e31ด"],
      ["موعد الطبيب يوم الأحد", "طبيب"],
      ["الفاتورة رقم ٢٠٢٦", "٢٠٢٦"],
      ["Встреча с Анной в четверг", "анной"],
      ["allergies to peanuts", "allergic"],
    ];
    for (const [text, query] of words) {
      const id = await turn("Words", text, "Ok.");
      expect(await find(query), query).toContain(id);
    }
    expect(await find("苹派")).toEqual([]);
  });

  it("reads messages from when they were stored as plain text", async () => {
    await chat("Old");
    const old = await db.message.create({
      data: {
        instanceId: "ann",
        conversationId: "Old",
        role: "user",
        content: "Remind me of the Hoboken lease",
      },
    });
    expect(await find("hoboken")).toEqual([old.id]);
  });

  it("never keeps a message from being saved", async () => {
    await chat("Huge");
    const different = Array.from({ length: 300_000 }, (_, i) =>
      (i * 7919).toString(36),
    ).join(" ");
    for (const text of [different, "ﷺ".repeat(200_000), "界".repeat(200_000)]) {
      await turn("Huge", text, `${text} end`);
    }
    for (const content of [{}, [], [1, null, { type: "text" }], "", 5]) {
      await db.message.create({
        data: {
          instanceId: "ann",
          conversationId: "Huge",
          role: "user",
          content,
        },
      });
    }
    expect(await db.message.count()).toBe(11);
  });

  it("uses the index", async () => {
    const [plan] = (await postgres.exec(`
      EXPLAIN SELECT "id" FROM composio_claw_message m
      WHERE composio_claw_message_words(m."instanceId", m."content") @@ '''ann'' & ''plan'''::tsquery
        AND m."messageType" = 'regular' AND NOT m."memoryOff"
    `)) as { rows: object[] }[];
    expect(JSON.stringify(plan!.rows)).toContain(
      "composio_claw_message_words_idx",
    );
  });
});
