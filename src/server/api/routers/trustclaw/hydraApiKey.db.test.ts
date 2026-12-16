// Saving, showing and removing a person's own HydraDB key, against a real
// Postgres and a stand-in HydraDB (tests/hydra/server.ts).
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
import type { createTRPCContext } from "~/server/api/trpc";
import {
  DATABASE,
  KEY,
  type OwnIndex,
  startOwnIndex,
} from "../../../../../tests/hydra/own-index";

vi.mock("next/server", () => ({ after: () => undefined }));
vi.mock("~/server/auth", () => ({ auth: {} }));
vi.mock("./activity-memory", () => ({ recordActivity: vi.fn() }));

type Session = NonNullable<
  Awaited<ReturnType<typeof createTRPCContext>>["session"]
>;

async function callers() {
  const { createCallerFactory, router } = await import("~/server/api/trpc");
  const { setHydraApiKey } = await import("./setHydraApiKey");
  const { clearHydraApiKey } = await import("./clearHydraApiKey");
  const { getHydraKeyStatus } = await import("./getHydraKeyStatus");
  const { startHydraCopy } = await import("./startHydraCopy");
  const { deleteInstance } = await import("./deleteInstance");
  const create = createCallerFactory(
    router({
      setHydraApiKey,
      clearHydraApiKey,
      getHydraKeyStatus,
      startHydraCopy,
      deleteInstance,
    }),
  );
  return (instanceId: string) =>
    create({
      headers: new Headers(),
      session: { user: { id: `user-${instanceId}` } } as Session,
    });
}

let own: OwnIndex;
let as: Awaited<ReturnType<typeof callers>>;
let ann: string;

beforeAll(async () => {
  own = await startOwnIndex();
  as = await callers();
}, 60_000);
afterAll(() => own.stop());
beforeEach(async () => {
  ann = await own.person(null);
  own.hydra.allow(KEY, DATABASE);
});
afterEach(async () => {
  own.hydra.onRequest = () => undefined;
  own.hydra.deleteDatabase(DATABASE);
  await own.db.user.deleteMany();
});

const newKey = { apiKey: KEY, database: DATABASE, copyMemory: true };
const stored = () =>
  own.db.composioClawInstance.findUniqueOrThrow({
    where: { id: ann },
    select: { hydraApiKey: true, hydraDatabase: true },
  });

describe("a person's own HydraDB key", () => {
  it("is checked, saved sealed, shown by its end and removed", async () => {
    const me = as(ann);
    expect(await me.getHydraKeyStatus()).toEqual({
      hasKey: false,
      database: null,
      keyHint: null,
      copiesMemory: true,
      copyOn: false,
      copy: null,
    });
    await own.remember(ann, "m1", "Likes tea");
    expect(
      await me.setHydraApiKey({
        apiKey: ` ${KEY} `,
        database: DATABASE,
        copyMemory: true,
      }),
    ).toEqual({ ok: true, leftCollection: null });
    expect((await stored()).hydraApiKey).toMatch(/^enc:v1:/);
    await own.copy(ann);
    const status = await me.getHydraKeyStatus();
    expect(status).toEqual({
      hasKey: true,
      database: DATABASE,
      keyHint: "…cdef",
      copiesMemory: true,
      copyOn: true,
      copy: { total: 1, copied: 1, refused: 0, toRemove: 0, problem: null },
    });
    expect(await me.clearHydraApiKey({ deleteCopy: true })).toEqual({
      ok: true,
      leftCollection: null,
    });
    expect(await stored()).toEqual({ hydraApiKey: null, hydraDatabase: null });
    expect(own.hydra.collections(DATABASE)).toEqual([]);
  });

  it("gets no memory from the card of the version before, until asked", async () => {
    const me = as(ann);
    await own.remember(ann, "m1", "Likes tea");
    await me.setHydraApiKey({ apiKey: KEY, database: DATABASE });
    await own.copy(ann);
    expect(own.there()).toEqual([]);
    expect(await me.getHydraKeyStatus()).toMatchObject({
      hasKey: true,
      keyHint: "…cdef",
      copyOn: false,
      copy: null,
    });
    await me.startHydraCopy();
    await own.copy(ann);
    expect(own.there()).toEqual(["m1: Likes tea"]);
    expect(await me.getHydraKeyStatus()).toMatchObject({
      copyOn: true,
      copy: { copied: 1 },
    });
    // That card removes the key without saying anything about a copy.
    expect(await me.clearHydraApiKey()).toEqual({
      ok: true,
      leftCollection: null,
    });
    expect((await stored()).hydraApiKey).toBeNull();
    await expect(me.startHydraCopy()).rejects.toThrow("can't be read any more");
  });

  it("takes the copy there with the agent only when asked", async () => {
    for (const deleteCopy of [undefined, false, true]) {
      const bob = await own.person();
      await own.remember(bob, "m1", "Likes tea");
      await own.copy(bob);
      expect(
        await as(bob).deleteInstance(
          deleteCopy === undefined ? undefined : { deleteCopy },
        ),
      ).toEqual({ success: true, leftCollection: null });
      expect(own.there()).toEqual(deleteCopy ? [] : ["m1: Likes tea"]);
      own.hydra.deleteDatabase(DATABASE);
    }
  });

  it("says which copy is left when the agent goes and HydraDB is down", async () => {
    await as(ann).setHydraApiKey(newKey);
    await own.remember(ann, "m1", "Likes tea");
    await own.copy(ann);
    const [collection] = own.hydra.collections(DATABASE);
    own.hydra.onRequest = () => ({ status: 503 });
    expect(await as(ann).deleteInstance({ deleteCopy: true })).toEqual({
      success: true,
      leftCollection: collection,
    });
    expect(await own.db.composioClawInstance.count()).toBe(0);
  });

  it("isn't saved when it can't work, and never comes back in the error", async () => {
    const me = as(ann);
    const problem = (apiKey: string, database = DATABASE) =>
      me.setHydraApiKey({ apiKey, database }).then(
        () => "saved",
        (error: Error) => error.message,
      );
    expect(await problem("hk_wrong")).toBe("HydraDB didn't accept that key.");
    expect(await problem(KEY, "nowhere")).toBe(
      `That key works, but it can't reach "nowhere". It can reach: ${DATABASE}.`,
    );
    own.hydra.onRequest = () => ({ status: 503 });
    expect(await problem(KEY)).toBe(
      "Couldn't reach HydraDB to validate the key. Try again.",
    );
    const odd = await problem("hk_with\u2028line");
    expect(odd).toContain("That doesn't look like an API key");
    expect(odd).not.toContain("hk_with");
    expect(await stored()).toEqual({ hydraApiKey: null, hydraDatabase: null });
  });

  it("keeps the one that works when a new one doesn't", async () => {
    const me = as(ann);
    await me.setHydraApiKey(newKey);
    const before = await stored();
    await expect(
      me.setHydraApiKey({ apiKey: "hk_wrong", database: DATABASE }),
    ).rejects.toThrow();
    expect(await stored()).toEqual(before);
  });

  it("is for Ultra Agent alone where the site has a HydraDB for everybody", async () => {
    const me = as(ann);
    await me.setHydraApiKey(newKey);
    const site = { HYDRADB_API_KEY: "hk_site", HYDRADB_DATABASE: "site" };
    Object.assign(own.env, site);
    try {
      expect(await me.getHydraKeyStatus()).toMatchObject({
        hasKey: true,
        copiesMemory: false,
        copy: null,
      });
    } finally {
      for (const name of Object.keys(site))
        Object.assign(own.env, { [name]: undefined });
    }
  });

  it("can be replaced and removed when it can't be read any more", async () => {
    const me = as(ann);
    await me.setHydraApiKey(newKey);
    const broken = () =>
      own.db.composioClawInstance.update({
        where: { id: ann },
        data: { hydraApiKey: "enc:v1:broken" },
      });
    await broken();
    expect(await me.getHydraKeyStatus()).toMatchObject({
      hasKey: true,
      keyHint: null,
      copy: null,
    });
    await own.remember(ann, "m1", "Likes tea");
    expect(await own.copy(ann)).toBeNull();
    await me.setHydraApiKey(newKey);
    expect((await me.getHydraKeyStatus()).keyHint).toBe("…cdef");
    await broken();
    // Nobody but the person can delete that copy.
    expect(await me.clearHydraApiKey({ deleteCopy: true })).toEqual({
      ok: true,
      leftCollection: expect.stringMatching(/^claw_memory_/) as string,
    });
    expect((await stored()).hydraApiKey).toBeNull();
  });
});
