// A space's shared memory where the site has its own HydraDB: the content goes
// to the space's collection as before, and nothing into the built-in store.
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
} from "../../../../tests/db/postgres";
import type * as Hydra from "~/server/clients/hydradb";
import type * as Db from "~/server/clients/db";
import type { OfficeLine } from "../hydra-mirror";
import type * as Access from "./access";
import type * as BotLines from "./bot-lines";
import type * as Items from "./items";
import type * as Search from "./search";

const hydra = vi.hoisted(() => ({
  ingestText: vi.fn(),
  ingestBatch: vi.fn(),
  ingestFile: vi.fn(),
  remove: vi.fn(),
  query: vi.fn(),
}));
vi.mock("~/server/clients/hydradb", async (original) => ({
  ...(await original<typeof Hydra>()),
  isHydraConfigured: () => true,
  hydraIngestTextDocument: hydra.ingestText,
  hydraIngestTextDocumentBatch: hydra.ingestBatch,
  hydraIngestKnowledgeFile: hydra.ingestFile,
  hydraDeleteKnowledge: hydra.remove,
  hydraQuery: hydra.query,
}));

let postgres: TestPostgres;
let db: typeof Db.db;
let access: typeof Access;
let items: typeof Items;
let lines: typeof BotLines;
let search: typeof Search;
let HydraError: typeof Hydra.HydraError;

beforeAll(async () => {
  postgres = await startPostgres();
  // The client reads it when it is imported.
  process.env.DATABASE_URL = postgres.url;
  ({ db } = await import("~/server/clients/db"));
  ({ HydraError } = await import("~/server/clients/hydradb"));
  access = await import("./access");
  items = await import("./items");
  lines = await import("./bot-lines");
  search = await import("./search");
}, 60_000);

afterAll(async () => {
  await db.$disconnect();
  await postgres.close();
});

beforeEach(async () => {
  vi.resetAllMocks();
  hydra.ingestText.mockResolvedValue({ status: "queued" });
  hydra.ingestFile.mockResolvedValue({ status: "queued" });
  hydra.remove.mockResolvedValue(undefined);
  await db.user.deleteMany();
  await db.user.create({
    data: { id: "ana", name: "Ana Example", email: "ana@example.test" },
  });
  await db.officeSpace.create({
    data: {
      id: "team",
      name: "Team",
      ownerUserId: "ana",
      members: { create: [{ userId: "ana", role: "owner" }] },
    },
  });
});

const ana = () => access.requireSpaceMember("ana", "team");
const collection = async () => access.spaceCollection(await ana());
const share = async () =>
  items.shareToSpace({
    membership: await ana(),
    title: "Pricing",
    text: "We charge per seat.",
  });
const rows = () =>
  db.officeSpaceItem.findMany({ select: { id: true, hydraId: true } });

describe("on a site with HydraDB", () => {
  it("a note and a file go to the space's collection only", async () => {
    const note = await share();
    const file = await items.uploadFileToSpace({
      membership: await ana(),
      file: new File(["Blue Door"], "venue.md", { type: "text/markdown" }),
    });

    expect(hydra.ingestText).toHaveBeenCalledWith({
      collection: await collection(),
      source: expect.objectContaining({ id: note.hydraId }) as object,
    });
    expect(hydra.ingestFile).toHaveBeenCalledWith(
      expect.objectContaining({
        id: file.hydraId,
        collection: await collection(),
        fileName: "venue.md",
      }),
    );
    expect(await rows()).toEqual(
      expect.arrayContaining([
        { id: note.id, hydraId: note.hydraId },
        { id: file.id, hydraId: file.hydraId },
      ]),
    );
    expect(await db.memoryItem.count()).toBe(0);
  });

  it("what it refuses isn't listed", async () => {
    hydra.ingestText.mockResolvedValue({ status: "failed", error: "full" });
    await expect(share()).rejects.toThrow("Couldn't share that: full");
    expect(await rows()).toEqual([]);
  });

  it("a seated bot's accepted lines are listed", async () => {
    await db.officeSpaceSeat.create({
      data: { spaceId: "team", userId: "ana", botId: "gus", shareWork: true },
    });
    hydra.ingestBatch.mockImplementation(
      ({ sources }: { sources: { id: string }[] }) =>
        Promise.resolve(
          sources.map(({ id }, i) => ({ id, status: i ? "failed" : "queued" })),
        ),
    );
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const bot = { id: "gus", name: "Gus" } as OfficeLine["bot"];
    const line = (text: string): OfficeLine => ({
      bot,
      kind: "activity",
      at: null,
      text,
    });
    await lines.mirrorLinesIntoSpaces({
      userId: "ana",
      feedName: "Grok Bot",
      receivedAt: new Date(),
      lines: [line("Found three copies"), line("Lost one")],
    });
    const list = await items.listSpaceItems(await ana(), {
      limit: 40,
      botLines: true,
    });
    expect(list.items.map((item) => item.label)).toEqual([
      "Gus: Found three copies",
    ]);
    expect(await db.memoryItem.count()).toBe(0);
  });

  it("a search asks the collection", async () => {
    hydra.query.mockResolvedValue({
      hits: [{ content: "Per seat.", metadata: { ownerName: "Ana" } }],
    });
    const hits = await search.searchSpace({
      membership: await ana(),
      query: "charge",
    });
    expect(hydra.query).toHaveBeenCalledWith(
      expect.objectContaining({ collection: await collection() }),
    );
    expect(hits[0]).toMatchObject({
      text: "Per seat.",
      from: { owner: "Ana" },
    });
  });

  it("an item leaves the list once HydraDB has no copy, and not before", async () => {
    const { id: itemId } = await share();
    const remove = async () =>
      items.deleteSpaceItem({ membership: await ana(), itemId });
    hydra.remove.mockRejectedValue(new HydraError("down", 503));
    await expect(remove()).rejects.toThrow("down");
    expect(await rows()).toHaveLength(1);

    hydra.remove.mockRejectedValue(new HydraError("not there", 404));
    await remove();
    expect(await rows()).toEqual([]);
  });
});
