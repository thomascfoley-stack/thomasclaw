// Copying to a person's own HydraDB, against a real Postgres and a stand-in
// service (tests/hydra/server.ts).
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
let logged: string[];

beforeAll(async () => {
  background.current = new Background();
  own = await startOwnIndex();
}, 60_000);
afterAll(() => own.stop());

beforeEach(() => {
  logged = [];
  vi.spyOn(console, "error").mockImplementation((...args: string[]) => {
    logged.push(args.join(" "));
  });
});
afterEach(async () => {
  const { hydra } = own;
  background.current.forget();
  hydra.onRequest = () => undefined;
  hydra.refusesItem = hydra.refusesRequestWith = hydra.ignores = () => false;
  hydra.indexesAtOnce = true;
  hydra.deleteDatabase(DATABASE);
  hydra.requests.length = 0;
  await own.db.user.deleteMany();
  vi.restoreAllMocks();
  // Nothing may ever say the key, whatever went wrong.
  expect(logged.join("\n")).not.toContain("hk_");
});

const ingests = () => own.hydra.calls("POST", "/context/ingest");
// The ids of each upload.
const sent = () => ingests().map(({ ids }) => [...ids].sort().join());
const waiting = async (instanceId: string) =>
  (
    await own.db.memoryIndexRemoval.findMany({
      where: { instanceId },
      orderBy: { itemId: "asc" },
    })
  ).map((row) => row.itemId);

describe("copying", () => {
  it("copies everything of the person, and nothing of anybody else", async () => {
    const ann = await own.person();
    const bob = await own.person(null);
    await own.remember(ann, "m1", "Likes tea", "sales");
    await own.file(ann, "f1", "The plan for spring", "Plan.pdf");
    await own.remember(bob, "m2", "Bob likes coffee");
    await own.memory.saveDocuments({ spaceId: `space-of-${ann}` }, [
      { id: "s1", title: "Shared", type: "note", text: "For the team" },
    ]);

    expect(await own.status(ann)).toMatchObject({ total: 2, copied: 0 });
    expect(await own.copy(ann)).toBeNull();
    expect(await own.copy(bob)).toBeNull();
    expect(await own.status(ann)).toEqual({
      total: 2,
      copied: 2,
      refused: 0,
      toRemove: 0,
      problem: null,
    });
    expect([...own.hydra.items(DATABASE, "memory").values()]).toMatchObject([
      { id: "m1", text: "Likes tea", tags: { bucket: "sales" } },
    ]);
    const [file] = own.hydra.items(DATABASE, "knowledge").values();
    expect(file).toMatchObject({
      id: "f1",
      tags: { doc_type: "file", title: "Plan.pdf" },
    });
    expect(file!.text).toContain("The plan for spring");
    expect(own.hydra.collections(DATABASE)).toEqual([
      expect.stringMatching(/^claw_memory_[0-9a-f]{20}$/),
    ]);

    // Nothing left to do: it isn't even asked.
    own.hydra.requests.length = 0;
    expect(await own.copy(ann)).toBeNull();
    expect(own.hydra.requests).toEqual([]);
  });

  it("sends again what changed, also its bucket, and only that", async () => {
    const ann = await own.person();
    await own.remember(ann, "m1", "Likes tea", "sales");
    await own.remember(ann, "m2", "Likes cake", "sales");
    await own.copy(ann);
    own.hydra.requests.length = 0;
    await own.remember(ann, "m1", "Likes coffee", "sales");
    await own.remember(ann, "m2", "Likes cake", "sales");
    expect(await own.status(ann)).toMatchObject({ total: 2, copied: 1 });
    await own.copy(ann);
    expect(sent()).toEqual(["m1"]);
    expect(own.there()).toEqual(["m1: Likes coffee", "m2: Likes cake"]);

    await own.db.$transaction((tx) =>
      own.memory.moveBucket(ann, "sales", "general", tx),
    );
    await own.copy(ann);
    expect(own.hydra.items(DATABASE, "memory").get("m1")?.tags.bucket).toBe(
      "general",
    );
  });

  it("copies a lot in batches, and goes on where it stopped", async () => {
    const ann = await own.person();
    await own.postgres.exec(`
      INSERT INTO composio_claw_memory_item
        ("ownerId", "kind", "id", "instanceId", "title", "type", "contentHash", "sizeBytes", "updatedAt")
      SELECT '${ann}', 'memory', 'm' || n, '${ann}', 'Fact', 'memory', 'x', 10, now() - interval '1 hour'
      FROM generate_series(1, 340) n;
      INSERT INTO composio_claw_memory_passage ("ownerId", "kind", "itemId", "seq", "text")
      SELECT '${ann}', 'memory', 'm' || n, 0, 'Fact ' || n FROM generate_series(1, 340) n;
    `);
    // The time is up after the third request.
    vi.useFakeTimers({ toFake: ["Date"] });
    const until = Date.now() + 1_000;
    own.hydra.onRequest = () => {
      if (ingests().length === 3) vi.setSystemTime(until + 1);
    };
    await own.copy(ann, until);
    own.hydra.onRequest = () => undefined;
    vi.useRealTimers();
    expect(await own.status(ann)).toMatchObject({ total: 340, copied: 110 });
    await own.copy(ann);
    expect(await own.status(ann)).toMatchObject({ total: 340, copied: 340 });
    const ids = ingests().flatMap((request) => request.ids);
    expect(ids.length).toBe(340);
    expect(new Set(ids).size).toBe(340);
  });

  it("copies in the background after a save, whatever follows at once included", async () => {
    const ann = await own.person();
    background.current.forget();
    await own.remember(ann, "m1", "Likes tea");
    await own.file(ann, "f1", "A file");
    expect(own.there()).toEqual([]);
    await background.current.run();
    expect(own.there().length).toBe(2);
    expect(own.hydra.calls("GET", "/databases").length).toBe(1);

    await own.forget(ann, "m1");
    await background.current.run();
    expect([...own.hydra.items(DATABASE, "memory")]).toEqual([]);
    // Nothing new, nothing to do.
    own.hydra.requests.length = 0;
    await own.file(ann, "f1", "A file");
    await own.forget(ann, "nothing");
    await background.current.run();
    expect(own.hydra.requests).toEqual([]);
  });

  it("does nothing where the site has a HydraDB for everybody", async () => {
    const ann = await own.person();
    background.current.forget();
    Object.assign(own.env, {
      HYDRADB_API_KEY: "hk_site",
      HYDRADB_DATABASE: "site",
    });
    try {
      await own.remember(ann, "m1", "Likes tea");
      await background.current.run();
      await own.copy(ann);
      await own.memory.copyForEverybody(inAWhile());
      expect(own.hydra.requests).toEqual([]);
    } finally {
      Object.assign(own.env, {
        HYDRADB_API_KEY: undefined,
        HYDRADB_DATABASE: undefined,
      });
    }
  });
});

describe("forgetting", () => {
  it("removes what was forgotten before it copies anything new", async () => {
    const ann = await own.person();
    await own.remember(ann, "m1", "One");
    await own.remember(ann, "m2", "Two");
    await own.file(ann, "f1", "A file");
    await own.copy(ann);
    own.hydra.requests.length = 0;
    await own.forget(ann, "m1");
    await own.forget(ann, "f1", "document");
    await own.remember(ann, "m3", "Three");
    expect((await own.status(ann)).toRemove).toBe(2);
    await own.copy(ann);
    expect(own.there()).toEqual(["m2: Two", "m3: Three"]);
    expect(
      own.hydra.requests.map((r) => `${r.method} ${r.path} ${r.ids.join()}`),
    ).toEqual([
      "GET /databases ",
      "DELETE /context m1",
      "DELETE /context f1",
      "POST /context/ingest m3",
    ]);
    expect(await waiting(ann)).toEqual([]);
  });

  it("tries again later with what is still being indexed there", async () => {
    const ann = await own.person();
    await own.remember(ann, "m1", "One");
    await own.copy(ann);
    own.hydra.indexesAtOnce = false;
    await own.remember(ann, "m2", "Two");
    await own.copy(ann);
    await own.forget(ann, "m1");
    await own.forget(ann, "m2");
    expect(await own.copy(ann)).toBeNull();
    expect(await waiting(ann)).toEqual(["m2"]);
    own.hydra.finishIndexing();
    await own.copy(ann);
    expect(await waiting(ann)).toEqual([]);
    expect(own.there()).toEqual([]);
  });

  it("is done with what isn't there any more", async () => {
    const ann = await own.person();
    for (const id of ["m1", "m2", "m3"]) await own.remember(ann, id, id);
    await own.copy(ann);
    const here = own.hydra.items(DATABASE, "memory");
    const [collection] = own.hydra.collections(DATABASE);
    await own.settings.disconnectOwnIndex(ann, { deleteCopy: true });
    await own.settings.connectOwnIndex(
      ann,
      { apiKey: KEY, database: DATABASE },
      { copyMemory: true },
    );
    await own.copy(ann);
    expect(own.hydra.collections(DATABASE)).not.toContain(collection);
    // The person removed one of them there by hand.
    const [now] = own.hydra.collections(DATABASE);
    for (const id of ["m1", "m2", "m3"]) await own.forget(ann, id);
    own.hydra.onRequest = async ({ method }) => {
      if (method !== "DELETE" || !here.has("m2")) return;
      here.delete("m2");
      await fetch(`${own.hydra.url}/context`, {
        method: "DELETE",
        headers: {
          authorization: `Bearer ${KEY}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          database: DATABASE,
          collection: now,
          type: "memory",
          ids: ["m2"],
        }),
      });
    };
    expect(await own.copy(ann)).toBeNull();
    expect(own.there()).toEqual([]);
    expect(await waiting(ann)).toEqual([]);
  });

  it("finds a copy that arrived after its item was forgotten", async () => {
    const ann = await own.person();
    await own.remember(ann, "m1", "A secret");
    const [arrived, go] = [gate(), gate()];
    own.hydra.onRequest = async ({ path }) => {
      if (path !== "/context/ingest") return;
      arrived.open();
      await go.opened;
    };
    const copying = own.copy(ann);
    await arrived.opened;
    await own.forget(ann, "m1");
    // Another process takes it off the list before the copy is there.
    await own.copy(ann);
    expect(await waiting(ann)).toEqual([]);
    go.open();
    await copying;
    expect(own.there()).toEqual(["m1: A secret"]);
    expect(await waiting(ann)).toEqual(["m1"]);
    await own.copy(ann);
    expect(own.there()).toEqual([]);
    expect(await waiting(ann)).toEqual([]);
  });

  it("removes a copy it never heard back about", async () => {
    const ann = await own.person();
    await own.remember(ann, "m1", "A secret");
    own.hydra.onRequest = ({ path }) =>
      path === "/context/ingest" ? "hang up" : undefined;
    expect(await own.copy(ann)).toBe("down");
    expect(own.there()).toEqual(["m1: A secret"]);
    expect((await own.status(ann)).copied).toBe(0);
    await own.forget(ann, "m1");
    own.hydra.onRequest = () => undefined;
    expect(await own.copy(ann)).toBeNull();
    expect(own.there()).toEqual([]);
  });

  it("keeps a copy that was saved again while its old one was being removed", async () => {
    const ann = await own.person();
    await own.remember(ann, "m1", "Old");
    await own.copy(ann);
    await own.forget(ann, "m1");
    const [arrived, go] = [gate(), gate()];
    own.hydra.onRequest = async ({ method }) => {
      if (method !== "DELETE") return;
      arrived.open();
      await go.opened;
    };
    const removing = own.copy(ann, Date.now() + 2_000);
    await arrived.opened;
    await own.remember(ann, "m1", "New");
    await own.copy(ann);
    expect(own.there()).toEqual(["m1: New"]);
    go.open();
    await removing;
    await own.copy(ann);
    expect(own.there()).toEqual(["m1: New"]);
  });
});

describe("two at once", () => {
  it("ends with one of everything", async () => {
    const ann = await own.person();
    for (let n = 1; n <= 30; n++) await own.remember(ann, `m${n}`, `Fact ${n}`);
    await Promise.all([own.copy(ann), own.copy(ann), own.copy(ann)]);
    expect(own.there().sort()).toEqual(
      Array.from({ length: 30 }, (_, i) => `m${i + 1}: Fact ${i + 1}`).sort(),
    );
    expect(await own.status(ann)).toMatchObject({ copied: 30, toRemove: 0 });
  });

  it("doesn't leave an old text there that arrived after the new one", async () => {
    const ann = await own.person();
    await own.remember(ann, "m1", "Old");
    const [arrived, go] = [gate(), gate()];
    own.hydra.onRequest = async ({ body }) => {
      if (!body.includes("Old")) return;
      arrived.open();
      await go.opened;
    };
    const slow = own.copy(ann);
    await arrived.opened;
    await own.remember(ann, "m1", "New");
    await own.copy(ann);
    expect(own.there()).toEqual(["m1: New"]);
    expect((await own.status(ann)).copied).toBe(1);
    go.open();
    await slow;
    expect(own.there()).toEqual(["m1: Old"]);
    expect((await own.status(ann)).copied).toBe(0);
    await own.copy(ann);
    expect(own.there()).toEqual(["m1: New"]);
    expect((await own.status(ann)).copied).toBe(1);
  });
});

describe("what HydraDB refuses", () => {
  it("leaves one item out, asks once more and then not again", async () => {
    const ann = await own.person();
    for (const id of ["m1", "bad", "m2"]) await own.remember(ann, id, id);
    for (const id of ["f1", "badf", "f2"]) await own.file(ann, id, id);
    own.hydra.refusesItem = (item) => item.id.startsWith("bad");
    expect(await own.copy(ann)).toBeNull();
    expect(await own.status(ann)).toEqual({
      total: 6,
      copied: 4,
      refused: 2,
      toRemove: 0,
      problem: null,
    });
    expect(sent().sort()).toEqual(["bad", "bad,m1,m2", "badf", "badf,f1,f2"]);
    own.hydra.requests.length = 0;
    await own.copy(ann);
    expect(own.hydra.requests).toEqual([]);

    // It is sent again when it changes.
    own.hydra.refusesItem = () => false;
    await own.remember(ann, "bad", "Better");
    await own.copy(ann);
    expect(sent()).toEqual(["bad"]);
    expect(await own.status(ann)).toMatchObject({ copied: 5, refused: 1 });
  });

  it("finds the one that makes it refuse everything sent with it", async () => {
    const ann = await own.person();
    for (let n = 1; n <= 8; n++) await own.remember(ann, `m${n}`, `Fact ${n}`);
    await own.remember(ann, "with,comma", "Never sent");
    own.hydra.refusesRequestWith = (item) => item.id === "m6";
    expect(await own.copy(ann)).toBeNull();
    expect(await own.status(ann)).toMatchObject({
      total: 9,
      copied: 7,
      refused: 2,
      problem: null,
    });
    expect(ingests().some((r) => r.ids.includes("with,comma"))).toBe(false);
  });

  it("says so when it takes nothing at all, and copies everything later", async () => {
    const ann = await own.person();
    for (let n = 1; n <= 40; n++) await own.remember(ann, `m${n}`, `Fact ${n}`);
    own.hydra.refusesRequestWith = () => true;
    expect(await own.copy(ann)).toBe("refused");
    expect(ingests().length).toBeLessThan(25);
    expect(await own.status(ann)).toMatchObject({
      copied: 0,
      refused: 0,
      problem: own.words.refused,
    });
    own.hydra.refusesRequestWith = () => false;
    expect(await own.copy(ann)).toBeNull();
    expect(await own.status(ann)).toMatchObject({ copied: 40, problem: null });
  });

  it("sends what it got no answer about once per pass", async () => {
    const ann = await own.person();
    await own.remember(ann, "m1", "One");
    await own.remember(ann, "m2", "Two");
    own.hydra.ignores = (item) => item.id === "m2";
    await own.copy(ann);
    expect(sent()).toEqual(["m1,m2", "m2"]);
    expect(await own.status(ann)).toMatchObject({ copied: 1, refused: 0 });
    own.hydra.ignores = () => false;
    await own.copy(ann);
    expect(await own.status(ann)).toMatchObject({ copied: 2 });
  });
});

describe("when HydraDB can't be used", () => {
  it("catches up after it was down for a day", async () => {
    const ann = await own.person();
    await own.remember(ann, "m1", "Before");
    await own.remember(ann, "m2", "To forget");
    await own.copy(ann);
    own.hydra.onRequest = () => ({ status: 503 });
    for (let n = 0; n < 48; n++) {
      if (n === 10) await own.remember(ann, "m3", "Meanwhile");
      if (n === 20) await own.forget(ann, "m2");
      await own.memory.copyForEverybody(inAWhile());
    }
    expect((await own.status(ann)).problem).toBe(own.words.down);
    expect(own.there()).toEqual(["m1: Before", "m2: To forget"]);
    // One request per attempt is all it costs.
    expect(own.hydra.requests.length).toBeLessThan(60);

    own.hydra.onRequest = () => undefined;
    await own.memory.copyForEverybody(inAWhile());
    expect(own.there()).toEqual(["m1: Before", "m3: Meanwhile"]);
    expect(await own.status(ann)).toEqual({
      total: 2,
      copied: 2,
      refused: 0,
      toRemove: 0,
      problem: null,
    });
  });

  it("notices on its own that a problem is over, with nothing to copy", async () => {
    const ann = await own.person();
    await own.remember(ann, "m1", "One");
    await own.copy(ann);
    await own.db.composioClawInstance.update({
      where: { id: ann },
      data: { memoryIndexError: own.words.down },
    });
    await own.memory.copyForEverybody(inAWhile());
    expect((await own.status(ann)).problem).toBeNull();
  });

  it("gives up on an answer that doesn't come", async () => {
    const ann = await own.person();
    await own.remember(ann, "m1", "One");
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) =>
      timeout(ms / 100),
    );
    own.hydra.onRequest = ({ path }) =>
      path === "/context/ingest" ? new Promise(() => undefined) : undefined;
    expect(await own.copy(ann)).toBe("down");
    expect((await own.status(ann)).problem).toBe(own.words.down);
  });

  it("says when the key stopped working, and starts over with a new one", async () => {
    const ann = await own.person("hk_first");
    await own.remember(ann, "m1", "One");
    await own.copy(ann);
    own.hydra.revoke("hk_first");
    await own.remember(ann, "m2", "Two");
    expect(await own.copy(ann)).toBe("key");
    expect(await own.status(ann)).toMatchObject({
      total: 2,
      copied: 1,
      problem: own.words.key,
    });
    expect((await own.status(ann)).problem).not.toContain("hk_first");

    own.hydra.allow("hk_second", DATABASE);
    await own.settings.connectOwnIndex(
      ann,
      { apiKey: "hk_second", database: DATABASE },
      { copyMemory: true },
    );
    expect(await own.status(ann)).toMatchObject({ copied: 0, problem: null });
    await own.copy(ann);
    expect(await own.status(ann)).toMatchObject({ copied: 2, toRemove: 0 });
    // The old copy in the same database is gone, not left next to the new one.
    expect(own.hydra.collections(DATABASE).length).toBe(1);
  });

  it("says when the database was deleted", async () => {
    const ann = await own.person();
    await own.remember(ann, "m1", "One");
    await own.copy(ann);
    own.hydra.allow(KEY, "other");
    own.hydra.deleteDatabase(DATABASE);
    await own.remember(ann, "m2", "Two");
    await own.forget(ann, "m1");
    expect(await own.copy(ann)).toBe("database");
    expect(await own.status(ann)).toMatchObject({
      copied: 0,
      toRemove: 1,
      problem: own.words.database,
    });
    expect(ingests().length).toBe(1);

    await own.settings.connectOwnIndex(
      ann,
      { apiKey: KEY, database: "other" },
      { copyMemory: true },
    );
    await own.copy(ann);
    expect(own.there("other")).toEqual(["m2: Two"]);
    expect(await waiting(ann)).toEqual([]);
  });

  it("stops when it is asked to slow down, and goes on next time", async () => {
    const ann = await own.person();
    for (let n = 1; n <= 70; n++) await own.remember(ann, `m${n}`, `Fact ${n}`);
    own.hydra.onRequest = ({ path }) =>
      path === "/context/ingest" && ingests().length > 1
        ? { status: 429 }
        : undefined;
    expect(await own.copy(ann)).toBeNull();
    expect(ingests().length).toBe(2);
    expect(await own.status(ann)).toMatchObject({ copied: 10, problem: null });
    expect(await own.copy(ann)).toBe("busy");
    expect((await own.status(ann)).problem).toBe(own.words.busy);
    own.hydra.onRequest = () => undefined;
    expect(await own.copy(ann)).toBeNull();
    expect(await own.status(ann)).toMatchObject({ copied: 70, problem: null });
  });

  it("stops quietly when the account is deleted meanwhile", async () => {
    const ann = await own.person();
    background.current.forget();
    await own.remember(ann, "m1", "One");
    own.hydra.onRequest = async ({ path }) => {
      if (path !== "/context/ingest") return;
      await own.db.composioClawInstance.delete({ where: { id: ann } });
    };
    await background.current.run();
    expect(logged).toEqual([]);
    expect(await own.db.memoryItem.count({ where: { ownerId: ann } })).toBe(0);
  });
});

describe("the scheduled copy", () => {
  it("gives everybody a share, whoever has the most", async () => {
    const people = [await own.person(), await own.person(), await own.person()];
    for (const id of people) await own.remember(id, `${id}-m`, "One");
    await own.person();
    const broken = await own.person("hk_revoked");
    own.hydra.revoke("hk_revoked");
    await own.remember(broken, "m", "One");
    await own.memory.copyForEverybody(inAWhile());
    for (const id of people) {
      expect(await own.status(id)).toMatchObject({ copied: 1, problem: null });
    }
    expect((await own.status(broken)).problem).toBe(own.words.key);
  });

  it("doesn't wait for a service that is down for everybody", async () => {
    for (let n = 0; n < 12; n++) {
      const id = await own.person();
      await own.remember(id, "m", "One");
    }
    own.hydra.onRequest = () => ({ status: 500 });
    await own.memory.copyForEverybody(inAWhile());
    expect(own.hydra.requests.length).toBeLessThan(8);
  });

  it("starts nothing once its time is over", async () => {
    const ann = await own.person();
    await own.remember(ann, "m1", "One");
    await own.memory.copyForEverybody(Date.now() - 1);
    expect(own.hydra.requests).toEqual([]);
  });
});
