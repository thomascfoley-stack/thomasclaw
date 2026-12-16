// Connecting, changing and disconnecting a person's own HydraDB, against a
// real Postgres and a stand-in service (tests/hydra/server.ts).
import {
  afterAll,
  afterEach,
  beforeAll,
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

beforeAll(async () => {
  background.current = new Background();
  own = await startOwnIndex();
}, 60_000);
afterAll(() => own.stop());
afterEach(async () => {
  vi.restoreAllMocks();
  background.current.forget();
  own.hydra.onRequest = () => undefined;
  own.hydra.refusesItem = () => false;
  for (const name of [DATABASE, "other"]) own.hydra.deleteDatabase(name);
  own.hydra.requests.length = 0;
  await own.db.user.deleteMany();
});

const row = (id: string) =>
  own.db.composioClawInstance.findUniqueOrThrow({
    where: { id },
    select: {
      hydraApiKey: true,
      hydraDatabase: true,
      memoryCopySince: true,
      memoryIndexError: true,
    },
  });

async function withACopy(): Promise<string> {
  const ann = await own.person();
  await own.remember(ann, "m1", "One");
  await own.file(ann, "f1", "A file");
  await own.copy(ann);
  background.current.forget();
  own.hydra.requests.length = 0;
  return ann;
}

// Holds the first upload back until the test lets it through.
function holdUpload() {
  const [arrived, go] = [gate(), gate()];
  own.hydra.onRequest = async ({ path }) => {
    if (path !== "/context/ingest") return;
    arrived.open();
    await go.opened;
  };
  return { arrived: arrived.opened, letGo: go.open };
}

const connect = (
  id: string,
  apiKey = KEY,
  database = DATABASE,
  options: { copyMemory?: boolean; deleteOldCopy?: boolean } = {},
) =>
  own.settings.connectOwnIndex(
    id,
    { apiKey, database },
    { copyMemory: true, ...options },
  );

// Saved on the version before this one, or in a tab that still shows it: the
// card said that Ultra Agent uses the key, and nothing about memory.
describe("a key that was saved for something else", () => {
  async function withAnOldKey(): Promise<string> {
    const ann = await own.person(null);
    own.hydra.allow(KEY, DATABASE);
    await connect(ann, KEY, DATABASE, { copyMemory: false });
    return ann;
  }

  it("gets nothing of the person's memory, and no question", async () => {
    const ann = await withAnOldKey();
    await own.remember(ann, "m1", "My salary is 120k");
    await own.file(ann, "f1", "Divorce papers");
    await own.memory.copyForEverybody(inAWhile());
    await own.copy(ann);
    await own.forget(ann, "m1");
    await own.memory.searchItems(
      { instanceId: ann },
      { query: "divorce", limit: 5 },
    );
    await background.current.run();
    expect(own.hydra.requests).toEqual([]);
    expect(await own.settings.ownIndexStatus(ann)).toBeNull();
  });

  it("gets a copy once the person asks for it", async () => {
    for (const ask of [own.settings.startOwnCopy, connect]) {
      const ann = await withAnOldKey();
      await own.remember(ann, "m1", "One");
      await ask(ann);
      await background.current.run();
      expect(own.there()).toEqual(["m1: One"]);
      expect(await own.status(ann)).toMatchObject({ total: 1, copied: 1 });
      own.hydra.deleteDatabase(DATABASE);
    }
    const bob = await own.person(null);
    expect(await own.settings.startOwnCopy(bob)).toBe(false);
  });

  it("takes the place of one that had a copy without getting it", async () => {
    const ann = await withACopy();
    own.hydra.allow("hk_other", "other");
    await connect(ann, "hk_other", "other", { copyMemory: false });
    await own.remember(ann, "m2", "Two");
    await background.current.run();
    expect(own.there("other")).toEqual([]);
  });

  it("is removed without saying that a copy is left", async () => {
    const ann = await withAnOldKey();
    expect(
      await own.settings.disconnectOwnIndex(ann, { deleteCopy: true }),
    ).toEqual({ leftCollection: null });
    expect(own.hydra.requests).toEqual([]);
  });
});

describe("connecting", () => {
  it("copies everything there already is, with the key stored sealed", async () => {
    const ann = await own.person(null);
    await own.remember(ann, "m1", "One");
    await own.file(ann, "f1", "A file");
    await background.current.run();
    expect(await own.settings.ownIndexStatus(ann)).toBeNull();
    own.hydra.allow(KEY, DATABASE);
    const answer = await connect(ann);
    expect(answer).toEqual({ leftCollection: null });
    expect((await row(ann)).hydraApiKey).toMatch(/^enc:v1:/);
    await background.current.run();
    expect(await own.status(ann)).toMatchObject({ total: 2, copied: 2 });
  });

  it("with the same key again only retries what was refused", async () => {
    const ann = await withACopy();
    own.hydra.refusesItem = (item) => item.id === "bad";
    await own.remember(ann, "bad", "Bad");
    await own.copy(ann);
    expect(await own.status(ann)).toMatchObject({ copied: 2, refused: 1 });
    own.hydra.refusesItem = () => false;
    own.hydra.requests.length = 0;
    await connect(ann);
    await background.current.run();
    expect(await own.status(ann)).toMatchObject({ copied: 3, refused: 0 });
    expect(
      own.hydra.calls("POST", "/context/ingest").map((r) => r.ids),
    ).toEqual([["bad"]]);
  });

  it("to another database starts over there, and leaves the old copy or not", async () => {
    for (const deleteOldCopy of [false, true]) {
      const ann = await withACopy();
      own.hydra.allow(KEY, "other");
      await own.forget(ann, "f1", "document");
      await connect(ann, KEY, "other", { deleteOldCopy });
      await background.current.run();
      expect(own.there("other")).toEqual(["m1: One"]);
      expect(own.hydra.collections(DATABASE).length).toBe(
        deleteOldCopy ? 0 : 1,
      );
      expect(await own.status(ann)).toMatchObject({ copied: 1, toRemove: 0 });
      for (const name of [DATABASE, "other"]) own.hydra.deleteDatabase(name);
    }
  });

  it("with another key while a copy is on its way counts nothing twice", async () => {
    const ann = await own.person();
    await own.remember(ann, "m1", "One");
    const held = holdUpload();
    const copying = own.copy(ann);
    await held.arrived;
    own.hydra.allow("hk_other", DATABASE);
    own.hydra.allow("hk_other", "other");
    background.current.forget();
    // The same database: the old copy arrives after it was removed.
    await connect(ann, "hk_other");
    const hold = own.hydra.onRequest;
    own.hydra.onRequest = () => undefined;
    await own.copy(ann);
    expect(await own.status(ann)).toMatchObject({ copied: 1, toRemove: 0 });
    own.hydra.onRequest = hold;
    held.letGo();
    await copying;
    expect(own.hydra.collections(DATABASE).length).toBe(2);
    expect(await own.status(ann)).toMatchObject({ copied: 1, toRemove: 1 });
    await own.copy(ann);
    expect(own.hydra.collections(DATABASE).length).toBe(1);
    expect(own.there()).toEqual(["m1: One"]);
  });

  it("to another database while a copy is on its way copies it there as well", async () => {
    const ann = await own.person();
    await own.remember(ann, "m1", "One");
    const held = holdUpload();
    const copying = own.copy(ann);
    await held.arrived;
    own.hydra.allow(KEY, "other");
    await connect(ann, KEY, "other");
    held.letGo();
    await copying;
    expect(await own.status(ann)).toMatchObject({ copied: 0, toRemove: 0 });
    await own.copy(ann);
    expect(own.there("other")).toEqual(["m1: One"]);
  });
});

describe("disconnecting", () => {
  const gone = {
    hydraApiKey: null,
    hydraDatabase: null,
    memoryCopySince: null,
    memoryIndexError: null,
  };

  it("keeps the memory here, and the copy there unless asked", async () => {
    for (const deleteCopy of [false, true]) {
      const ann = await withACopy();
      const answer = await own.settings.disconnectOwnIndex(ann, { deleteCopy });
      expect(answer).toEqual({ leftCollection: null });
      await background.current.run();
      expect(await row(ann)).toEqual(gone);
      expect(own.there().length).toBe(deleteCopy ? 0 : 2);
      expect(await own.db.memoryItem.count({ where: { ownerId: ann } })).toBe(
        2,
      );
      expect(await own.settings.ownIndexStatus(ann)).toBeNull();
      own.hydra.deleteDatabase(DATABASE);
    }
  });

  it("works when HydraDB doesn't, and says what is left there", async () => {
    const ann = await withACopy();
    const [collection] = own.hydra.collections(DATABASE);
    own.hydra.onRequest = () => ({ status: 503 });
    expect(
      await own.settings.disconnectOwnIndex(ann, { deleteCopy: true }),
    ).toEqual({ leftCollection: collection });
    expect(await row(ann)).toEqual(gone);

    const bob = await own.person("hk_revoked");
    own.hydra.onRequest = () => undefined;
    own.hydra.revoke("hk_revoked");
    const { leftCollection } = await own.settings.disconnectOwnIndex(bob, {
      deleteCopy: true,
    });
    expect(leftCollection).toMatch(/^claw_memory_/);
  });

  it("also deletes what was on its way there at that moment", async () => {
    const ann = await own.person();
    background.current.forget();
    for (let n = 1; n <= 12; n++) await own.remember(ann, `m${n}`, `Fact ${n}`);
    const held = holdUpload();
    const copying = own.copy(ann);
    await held.arrived;
    const answer = await own.settings.disconnectOwnIndex(ann, {
      deleteCopy: true,
    });
    expect(answer).toEqual({ leftCollection: null });
    held.letGo();
    await copying;
    // Nothing follows what was on its way.
    expect(own.there().length).toBe(10);
    const wait = globalThis.setTimeout;
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((
      done: () => void,
      ms?: number,
    ) => wait(done, (ms ?? 0) / 1_000)) as typeof setTimeout);
    await background.current.run();
    expect(own.hydra.collections(DATABASE)).toEqual([]);
  });

  it("then connecting the same database again copies everything anew", async () => {
    const ann = await withACopy();
    await own.settings.disconnectOwnIndex(ann, { deleteCopy: false });
    // Forgotten while nothing was connected.
    await own.forget(ann, "m1");
    await connect(ann);
    await background.current.run();
    expect(await own.status(ann)).toMatchObject({ total: 1, copied: 1 });
    const hits = await own.memory.searchItems(
      { instanceId: ann },
      { query: "one", limit: 5 },
    );
    expect(hits).toEqual([]);
  });
});
