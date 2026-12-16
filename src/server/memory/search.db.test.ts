// What people ask and what has to be found for it, against a real Postgres.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { startPostgres, type TestPostgres } from "../../../tests/db/postgres";
import type * as Db from "~/server/clients/db";
import type * as Memory from "./index";

let postgres: TestPostgres;
let memory: typeof Memory;
let db: typeof Db.db;

beforeAll(async () => {
  postgres = await startPostgres();
  process.env.DATABASE_URL = postgres.url;
  ({ db } = await import("~/server/clients/db"));
  memory = await import("./index");
}, 60_000);

afterAll(async () => {
  await db.$disconnect();
  await postgres.close();
});

beforeEach(async () => {
  await db.user.deleteMany();
  await db.user.create({
    data: {
      id: "ann",
      name: "Ann",
      email: "ann@example.com",
      instances: { create: [{ id: "ann" }] },
    },
  });
});

const ann = { instanceId: "ann" };

async function remember(memories: Record<string, string>) {
  for (const [id, text] of Object.entries(memories)) {
    await memory.saveMemoryItem(ann, { id, text, bucket: "general" });
  }
}
const file = (id: string, text: string, title = id) => ({
  id,
  title,
  type: "file",
  text,
});
const search = (query: string, options: Partial<Memory.SearchOptions> = {}) =>
  memory.searchItems(ann, { query, limit: 5, ...options });
const find = async (query: string) => (await search(query)).map((h) => h.id);

async function expectFound(cases: [string, string[]][]) {
  for (const [query, expected] of cases) {
    expect([query, (await find(query)).sort()]).toEqual([query, expected]);
  }
}

// So many different words that none of them says anything.
const words = (n: number, from = 0) =>
  Array.from({ length: n }, (_, i) => `subject${from + i}`).join(" ");
const filler = (n: number) =>
  Array.from({ length: n }, (_, i) => `Paragraph ${i} has no news at all.`);

describe("long questions", () => {
  it("are looked up by their end as well as their start", async () => {
    await remember({ vet: "Biscuit's vet is Dr. Amaral", tea: "Likes tea" });
    const question = "Who is Biscuit's vet?";
    for (const query of [
      `${words(60)} ${question}`,
      `${question} ${words(60)}`,
      `${words(400)} ${question}`,
    ]) {
      expect((await find(query))[0]).toBe("vet");
    }
  });

  it("are in Japanese too", async () => {
    await remember({
      sister: "妹の誕生日は五月三日です。",
      evening: "会議の後は友達とご飯に行きます。",
    });
    const before =
      "今日は朝から会議が続いていて本当に疲れました。午後は少し休んでから資料をまとめるつもりで、夜は友達とご飯に行きます。";
    expect((await find(`${before}ところで妹の誕生日はいつ？`))[0]).toBe(
      "sister",
    );
  });
});

describe("a document", () => {
  it("that is named in the question is answered from, wherever the answer is", async () => {
    const clause = "One dog of up to 20 kg may live there.";
    const pages = filler(400);
    pages[300] = clause;
    await memory.saveDocuments(ann, [
      file("lease", pages.join("\n\n"), "Lisbon apartment lease.pdf"),
      file("list", "Milk, bread and dog food", "Shopping"),
    ]);
    const [hit] = await search("Does the Lisbon apartment lease allow a dog?");
    expect(hit!.id).toBe("lease");
    expect(hit!.text).toContain(clause);
  });

  it("is found by a short name that is also inside a word of its text", async () => {
    await memory.saveDocuments(ann, [
      file("rent", "Current address: Rua da Esperança 41.", "Rent"),
      file("tax", "Taxi receipts to declare before June.", "Tax"),
      file("art", "Started the project in March.", "Art"),
    ]);
    await expectFound([
      ["rent", ["rent"]],
      ["tax", ["tax"]],
      ["art", ["art"]],
    ]);
  });

  it("gives as many of its passages as were asked for", async () => {
    const page = (i: number) =>
      `Invoice ${i} is due. ${filler(40).join(" ")}`.slice(0, 1_400);
    const text = Array.from({ length: 12 }, (_, i) => page(i)).join("\n\n");
    await memory.saveDocuments(ann, [file("f", text)]);
    for (const passages of [1, 3, 6, 10]) {
      const [hit] = await search("invoice", { passages });
      expect(hit!.text.match(/is due/g)).toHaveLength(passages);
    }
  });
});

describe("words", () => {
  it("are found written with or without a hyphen", async () => {
    await remember({
      mail: "Prefers e-mail over calls",
      post: "The email went out",
      visit: "The on-site check-in is at nine",
      phone: "Her phone is from AT&T",
    });
    await expectFound([
      ["email", ["mail", "post"]],
      ["e-mail", ["mail", "post"]],
      ["emails", ["mail", "post"]],
      ["onsite", ["visit"]],
      ["on-site", ["visit"]],
      ["checkin", ["visit"]],
      ["AT&T", ["phone"]],
    ]);
  });

  it("are found by their start, when nothing has the word itself", async () => {
    await remember({
      dog: "Biscuit is a beagle",
      city: "My sister moved to Montreal",
      day: "Her birthday is in May",
      nuts: "Her allergy to nuts is serious",
      birth: "Gave birth in June",
    });
    await expectFound([
      ["bisc", ["dog"]],
      ["montr", ["city"]],
      ["birthda", ["day"]],
      ["is she allergic", ["nuts"]],
      // Not the start of "birthday": the word is there.
      ["birth", ["birth"]],
      ["bea", []],
    ]);
    const whole = (await search("Montreal"))[0]!.relevance;
    expect((await search("montr"))[0]!.relevance).toBeLessThan(whole);
  });

  it("are not whose something is, or that it is a memory or a document", async () => {
    await remember({ wifi: "The wifi password is on the fridge" });
    await memory.saveDocuments(ann, [
      file("f1", "Rent is due on the first", "x"),
    ]);
    await expectFound(
      [
        "memory",
        "memo",
        "memories",
        "document",
        "documentation",
        "project documents",
      ].map((query): [string, string[]] => [query, []]),
    );
    await remember({ pub: "The memorial is in June" });
    await expectFound([["memo", ["pub"]]]);
  });

  it("of one letter are grammar in Russian, not the start of everything", async () => {
    await remember({
      doctor: "Мой врач принимает на Садовой",
      road: "Вокзал и соседи далеко",
      anna: "Анна сказала, что яблоки вкусные",
    });
    await expectFound([
      ["К какому врачу я хожу с Анной", []],
      ["врач в центре", ["doctor"]],
      ["я и в с", []],
    ]);
  });

  it("are found in Arabic with and without their article", async () => {
    await remember({
      doctor: "موعدي مع الطبيب في المستشفى يوم الاثنين",
      school: "تبدأ المدرسة في سبتمبر",
    });
    await expectFound([
      ["طبيب", ["doctor"]],
      ["الطبيب", ["doctor"]],
      ["بالمستشفى", ["doctor"]],
      ["مستشفي", ["doctor"]],
      ["مدرسه", ["school"]],
    ]);
  });

  it("can be names that are grammar otherwise", async () => {
    await remember({
      will: "My brother Will runs a bakery",
      don: "Don from Hooli prefers calls",
      it: "Ask IT for a new laptop",
      none: "It will rain and they don't mind",
    });
    await expectFound([
      ["Who is Will?", ["will"]],
      ["who is will?", ["will"]],
      ["What does Don like", ["don"]],
      ["IT", ["it"]],
      ["Will it be what they are", []],
    ]);
  });
});

describe("the order", () => {
  it("puts a long memory with every word before short ones with one", async () => {
    await remember({
      answer: `Kidney check: the doctor said that Biscuit needs a diet. ${words(700)}`,
      ...Object.fromEntries(
        Array.from({ length: 8 }, (_, i) => [`short${i}`, `Biscuit ${i}`]),
      ),
      ...Object.fromEntries(
        Array.from({ length: 60 }, (_, i) => [`note${i}`, `Note ${i}`]),
      ),
    });
    expect(
      (await find("What did the doctor say about Biscuit's kidney?"))[0],
    ).toBe("answer");
  });

  it("looks at the ones that say little else when very many match", async () => {
    await remember({ what: "The project Atlas is an app for farmers" });
    await memory.saveDocuments(
      ann,
      Array.from({ length: 200 }, (_, i) =>
        file(
          `m${i}`,
          `Meeting ${i}: ${filler(6).join(" ")} The project Atlas came up and we moved on.`,
          `Meeting ${i}`,
        ),
      ),
    );
    expect((await find("What is the project Atlas?"))[0]).toBe("what");
  });

  it("is the same for one kind and for both, so lists can be merged", async () => {
    await remember({ m: "The lease ends in March", tea: "Likes tea" });
    await memory.saveDocuments(ann, [
      file("d", "The lease allows cats and dogs"),
      ...Array.from({ length: 20 }, (_, i) => file(`x${i}`, `Lease ${i}`)),
    ]);
    const query = "lease cats";
    const both = await search(query, { limit: 50 });
    for (const kind of ["memory", "document"] as const) {
      const one = await search(query, { limit: 50, kind });
      expect(one.map((h) => [h.id, h.relevance])).toEqual(
        both.filter((h) => h.kind === kind).map((h) => [h.id, h.relevance]),
      );
    }
  });

  it("has the same memory once, however often it was saved", async () => {
    await remember({
      ...Object.fromEntries(
        Array.from({ length: 5 }, (_, i) => [`same${i}`, "Biscuit is a dog"]),
      ),
      other: "Biscuit sleeps all day in the kitchen",
      last: "Likes tea",
    });
    expect(await find("Biscuit")).toEqual(["same4", "other"]);
    const filled = await search("Biscuit", { limit: 3, fill: "recent" });
    expect(filled.map((h) => h.id)).toEqual(["same4", "other", "last"]);
  });
});

describe("recall with a long memory", () => {
  const recall = (query: string, maxChars: number) =>
    memory.recallMemories(ann, {
      query,
      buckets: ["general"],
      maxItems: 20,
      maxChars,
    });
  const notes = Object.fromEntries(
    Array.from({ length: 12 }, (_, i) => [`n${i}`, `Note ${i} about work`]),
  );

  it("takes the part that answers, and leaves room for the others", async () => {
    await remember({
      long: `Biscuit's papers. ${filler(180).join(" ")} The insurance policy number of Biscuit is 620-098-114.`,
      second: "Insurance claims go to Joana",
      ...notes,
    });
    const { memories, complete } = await recall(
      "What is Biscuit's insurance policy number?",
      3_000,
    );
    expect(complete).toBe(false);
    expect(memories[0]!.id).toBe("long");
    expect(memories[0]!.text).toMatch(/^….*620-098-114\.$/s);
    expect(memories.map((m) => m.id)).toEqual(
      expect.arrayContaining(["second", "n0", "n11"]),
    );
    const chars = memories.reduce((sum, m) => sum + m.text.length, 0);
    expect(chars).toBeLessThanOrEqual(3_000);
    // Nothing else wanted the rest.
    expect(chars).toBeGreaterThan(2_500);
  });

  it("has it when it isn't the best match as well", async () => {
    await remember({
      long: `Biscuit's papers. ${filler(180).join(" ")} The chip number is 620-098-114.`,
      short: "The number of Biscuit's chip was checked by the vet in May",
      ...notes,
    });
    const { memories } = await recall("The number of Biscuit's chip?", 3_000);
    expect(memories[0]!.id).toBe("short");
    expect(memories.find((m) => m.id === "long")!.text).toContain(
      "620-098-114",
    );
  });
});
