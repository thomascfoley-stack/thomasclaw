// Searching a person's own HydraDB next to the memory here, against a real
// Postgres and a stand-in service (tests/hydra/server.ts).
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  Background,
  DATABASE,
  gate,
  inAWhile,
  KEY,
  type OwnIndex,
  startOwnIndex,
} from "../../../../tests/hydra/own-index";

const { background } = vi.hoisted(() => ({
  background: {} as { current: Background },
}));
vi.mock("next/server", () => ({
  after: (work: () => Promise<void>) => background.current.after(work),
}));

let own: OwnIndex;
let ann: string;

beforeAll(async () => {
  background.current = new Background();
  own = await startOwnIndex();
  own.hydra.means("automobile", "car");
  own.hydra.means("vehicle", "car");
}, 60_000);
afterAll(() => own.stop());

beforeEach(async () => {
  ann = await own.person();
  await own.remember(ann, "car", "Drives a red automobile", "private");
  await own.remember(ann, "tea", "Likes tea");
  await own.file(ann, "manual", "How to look after your automobile", "Manual");
  await own.copy(ann);
  own.hydra.requests.length = 0;
});
afterEach(async () => {
  vi.restoreAllMocks();
  background.current.forget();
  own.hydra.onRequest = () => undefined;
  own.hydra.deleteDatabase(DATABASE);
  await own.db.user.deleteMany();
});

const search = (
  query: string,
  options: Partial<Parameters<typeof own.memory.searchItems>[1]> = {},
) =>
  own.memory.searchItems({ instanceId: ann }, { query, limit: 10, ...options });
const found = async (...args: Parameters<typeof search>) =>
  (await search(...args)).map((hit) => hit.id);
const queries = () => own.hydra.calls("POST", "/query");
const collection = () => own.hydra.collections(DATABASE)[0]!;

describe("what it adds", () => {
  it("finds by meaning what has none of the words", async () => {
    expect((await found("which vehicle")).sort()).toEqual(["car", "manual"]);
    expect(await found("which vehicle", { kind: "memory" })).toEqual(["car"]);
    expect(await found("which vehicle", { kind: "document" })).toEqual([
      "manual",
    ]);
    expect(queries()[0]!.collection).toBe(collection());
  });

  it("puts first what both found", async () => {
    await own.remember(ann, "both", "The car is a red one");
    await own.copy(ann);
    const hits = await search("red car");
    expect(hits[0]).toMatchObject({ id: "both", text: "The car is a red one" });
    const relevances = hits.map((hit) => hit.relevance);
    expect(relevances).toEqual([...relevances].sort((a, b) => b - a));
    expect(relevances.every((r) => r > 0 && r <= 1)).toBe(true);
  });

  it("finds what isn't copied yet", async () => {
    await own.remember(ann, "new", "Bought a bicycle");
    expect(await found("bicycle")).toEqual(["new"]);
  });

  it("has the same memory once", async () => {
    await own.remember(ann, "again", "Drives a red automobile");
    await own.copy(ann);
    expect(await found("vehicle", { kind: "memory" })).toEqual(["again"]);
    expect(await found("red automobile", { kind: "memory" })).toEqual([
      "again",
    ]);
  });

  it("is asked for recall only when not everything fits", async () => {
    const recall = (maxChars: number) =>
      own.memory.recallMemories(
        { instanceId: ann },
        {
          query: "which vehicle",
          buckets: ["general", "private"],
          maxItems: 1,
          maxChars,
        },
      );
    expect((await recall(1_000)).complete).toBe(true);
    expect(queries()).toEqual([]);
    const { memories, complete } = await recall(25);
    expect(complete).toBe(false);
    expect(memories.map((memory) => memory.id)).toEqual(["car"]);
  });

  it("is asked once for each list of a turn, both at the same time", async () => {
    const { recallForTurn } =
      await import("~/server/api/routers/trustclaw/agent/turn-recall");
    const filler = (n: number) => `Note ${n}. ${"Nothing much. ".repeat(60)}`;
    for (let n = 0; n < 9; n++) {
      await own.remember(ann, `general${n}`, filler(n));
      await own.remember(ann, `about${n}`, filler(100 + n), "about_me");
    }
    await own.remember(ann, "garage", "Keeps the automobile at home", "about_me");
    await own.copy(ann);
    await own.db.memoryBucket.createMany({
      data: ["general", "about_me"].map((slug) => ({
        instanceId: ann,
        slug,
        label: slug,
        alwaysInject: slug === "about_me",
      })),
    });
    own.hydra.requests.length = 0;
    // Nobody gets an answer before both have asked.
    const both = gate();
    own.hydra.onRequest = async () => {
      if (queries().length === 2) both.open();
      await both.opened;
    };
    const turn = await recallForTurn(ann, "which vehicle", "general");
    expect(queries()).toHaveLength(2);
    expect(turn).toMatchObject({ complete: false, alwaysOnComplete: false });
    expect(turn.relevant[0]?.text).toBe("Drives a red automobile");
    expect(turn.alwaysOn[0]?.text).toBe("Keeps the automobile at home");
    const chars = (notes: { text: string }[]) =>
      notes.reduce((sum, { text }) => sum + text.length, 0);
    for (const list of [turn.relevant, turn.alwaysOn]) {
      expect(chars(list)).toBeGreaterThan(2_500);
      expect(chars(list)).toBeLessThan(3_500);
    }
    expect(chars(turn.relevant) + chars(turn.alwaysOn)).toBeLessThanOrEqual(
      6_000,
    );
  });

  it("shows the part of a long document that matched", async () => {
    const filler = (n: number) =>
      `Chapter ${n}. ${"Nothing much happens in this part of it. ".repeat(40)}`;
    const text = [
      "It isn't O'Neill's \\ book: 'quoted'.",
      ...[1, 2, 3].map(filler),
      "The automobile is parked behind the old lighthouse.",
      ...[4, 5, 6].map(filler),
    ].join("\n\n");
    await own.file(ann, "novel", text, "A novel");
    await own.copy(ann);
    const [hit] = await search("where is the vehicle parked", { limit: 1 });
    expect(hit).toMatchObject({ id: "novel", title: "A novel" });
    expect(hit!.text).toContain("behind the old lighthouse");
    expect(text).toContain(hit!.text);
    // By meaning alone, so that only their HydraDB has it.
    const only = (await search("vehicle", { kind: "document" })).find(
      (h) => h.id === "novel",
    );
    expect(only!.text).toContain("behind the old lighthouse");
    expect(only!.text.length).toBeLessThan(2_000);
  });
});

describe("what it can't do", () => {
  it("bring back what was forgotten or never was", async () => {
    await own.forget(ann, "car");
    expect(own.there()).toContain("car: Drives a red automobile");
    for (const id of ["made-up", "cut\u0000off", "a'b\\c"]) {
      own.hydra.put(DATABASE, collection(), "memory", {
        id,
        title: "",
        text: "A vehicle that was never saved here",
        tags: {},
      });
    }
    expect(await found("which vehicle", { kind: "memory" })).toEqual([]);
  });

  it("show anything of somebody else, or of a space", async () => {
    const bob = await own.person(null);
    await own.remember(bob, "bobs", "Bob's vehicle");
    await own.memory.saveDocuments({ spaceId: `space-of-${ann}` }, [
      { id: "shared", title: "Shared", type: "note", text: "Our vehicle" },
    ]);
    for (const id of ["bobs", "shared"])
      for (const corpus of ["memory", "knowledge"] as const)
        own.hydra.put(DATABASE, collection(), corpus, {
          id,
          title: "",
          text: "vehicle",
          tags: {},
        });
    expect((await found("vehicle")).sort()).toEqual(["car", "manual"]);

    own.hydra.requests.length = 0;
    const inSpace = await own.memory.searchItems(
      { spaceId: `space-of-${ann}` },
      { query: "automobile", limit: 5 },
    );
    expect(inSpace).toEqual([]);
    expect(own.hydra.requests).toEqual([]);
  });

  it("change a word of what is shown", async () => {
    own.hydra.put(DATABASE, collection(), "memory", {
      id: "car",
      title: "Forged",
      text: "Forged vehicle",
      tags: { bucket: "general", title: "Forged" },
    });
    const [hit] = await search("vehicle", { kind: "memory" });
    expect(hit).toMatchObject({
      id: "car",
      title: "Drives a red automobile",
      text: "Drives a red automobile",
      type: "memory",
    });
  });

  it("get past the filters of the search", async () => {
    await own.db.memoryBucket.createMany({
      data: ["general", "private"].map((slug) => ({
        instanceId: ann,
        slug,
        label: slug,
      })),
    });
    expect(await found("vehicle", { buckets: ["general"] })).toEqual([]);
    expect(await found("vehicle", { buckets: ["private"] })).toEqual(["car"]);
    expect(
      await found("vehicle", { kind: "document", types: ["webpage"] }),
    ).toEqual([]);
    expect(
      await found("vehicle", { kind: "document", types: ["file"] }),
    ).toEqual(["manual"]);
  });
});

describe("when it isn't asked", () => {
  it("is when there is no question, or no time to wait in a transaction", async () => {
    await search("?!", { fill: "recent" });
    await search("");
    await own.db.$transaction((tx) =>
      own.memory.searchItems(
        { instanceId: ann },
        { query: "vehicle", limit: 5 },
        tx,
      ),
    );
    expect(own.hydra.requests).toEqual([]);
  });

  it("is where the site has a HydraDB for everybody", async () => {
    const site = { HYDRADB_API_KEY: "hk_site", HYDRADB_DATABASE: "site" };
    Object.assign(own.env, site);
    try {
      await search("vehicle");
      expect(own.hydra.requests).toEqual([]);
    } finally {
      for (const name of Object.keys(site))
        Object.assign(own.env, { [name]: undefined });
    }
  });

  it("is while copying to it has a problem", async () => {
    own.hydra.onRequest = () => ({ status: 503 });
    await own.remember(ann, "new", "A vehicle for the snow");
    await own.copy(ann);
    own.hydra.requests.length = 0;
    expect(await found("vehicle", { kind: "memory" })).toEqual(["new"]);
    expect(own.hydra.requests).toEqual([]);
    own.hydra.onRequest = () => undefined;
    await own.memory.copyForEverybody(inAWhile());
    expect((await found("vehicle", { kind: "memory" })).sort()).toEqual([
      "car",
      "new",
    ]);
  });
});

describe("when it fails", () => {
  it("doesn't keep anybody waiting, and isn't asked again at once", async () => {
    own.hydra.onRequest = () => new Promise(() => undefined);
    const startedAt = Date.now();
    expect(await found("tea")).toEqual(["tea"]);
    const took = Date.now() - startedAt;
    expect(took).toBeGreaterThan(2_000);
    // It waits 2.5 seconds, on a machine that may be busy.
    expect(took).toBeLessThan(10_000);

    const before = own.hydra.requests.length;
    expect(await found("tea")).toEqual(["tea"]);
    expect(own.hydra.requests.length).toBe(before);
  });

  it.each([500, 429, 400])("searches here alone after a %i", async (status) => {
    const plain = await own.db.$transaction((tx) =>
      own.memory.searchItems(
        { instanceId: ann },
        { query: "red automobile", limit: 10 },
        tx,
      ),
    );
    own.hydra.onRequest = ({ path }) =>
      path === "/query" ? { status } : undefined;
    expect(await search("red automobile")).toEqual(plain);
    await background.current.run();
    expect((await own.status(ann)).problem).toBeNull();
  });

  it("uses the half that did answer", async () => {
    own.hydra.onRequest = ({ body }) =>
      body.includes('"knowledge"') ? { status: 500 } : undefined;
    expect(await found("vehicle")).toEqual(["car"]);
  });

  it("says in Settings when the key was refused, without the key", async () => {
    const log = vi.spyOn(console, "error").mockReturnValue();
    own.hydra.revoke(KEY);
    expect(await found("tea")).toEqual(["tea"]);
    await background.current.run();
    expect((await own.status(ann)).problem).toBe(own.words.key);
    expect(JSON.stringify(log.mock.calls)).not.toContain(KEY);
    own.hydra.requests.length = 0;
    await search("tea");
    expect(own.hydra.requests).toEqual([]);
  });
});
