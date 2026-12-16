// Files, links and text from apps in the built-in memory, against a real
// Postgres (tests/db/postgres.ts).
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { strToU8, zipSync } from "fflate";
import {
  startPostgres,
  type TestPostgres,
} from "../../../../../tests/db/postgres";
import type * as Env from "~/env";
import type * as Db from "~/server/clients/db";
import type * as WebFetch from "~/server/clients/web-fetch";
import type * as Memory from "~/server/memory";
import type * as Usage from "~/server/memory/usage";
import type * as Service from "./knowledge-service";

const { fetchPublicPage } = vi.hoisted(() => ({
  fetchPublicPage: vi.fn<typeof WebFetch.fetchPublicPage>(),
}));
vi.mock("~/server/clients/web-fetch", async (original) => ({
  ...(await original<typeof WebFetch>()),
  fetchPublicPage,
}));

let postgres: TestPostgres;
let db: typeof Db.db;
let env: typeof Env.env;
let memory: typeof Memory;
let usage: typeof Usage;
let knowledge: typeof Service;

beforeAll(async () => {
  postgres = await startPostgres();
  process.env.DATABASE_URL = postgres.url;
  ({ db } = await import("~/server/clients/db"));
  ({ env } = await import("~/env"));
  memory = await import("~/server/memory");
  usage = await import("~/server/memory/usage");
  knowledge = await import("./knowledge-service");
}, 60_000);

afterAll(async () => {
  await db.$disconnect();
  await postgres.close();
});

const ann = { instanceId: "ann" };

beforeEach(async () => {
  await db.user.deleteMany();
  await db.user.create({
    data: {
      id: "user",
      name: "Ann",
      email: "ann@example.com",
      instances: { create: [{ id: "ann" }] },
    },
  });
  fetchPublicPage.mockReset();
  Object.assign(env, { MEMORY_SITE_LIMIT_MB: undefined });
  usage.forgetSiteMemoryBytes();
});

const file = (name: string, content: string | Uint8Array) =>
  new File([new Uint8Array(Buffer.from(content))], name);
const upload = (
  name: string,
  content: string | Uint8Array,
  bucketSlug?: string,
) =>
  knowledge.ingestUploadedFile({
    ...ann,
    file: file(name, content),
    bucketSlug,
  });
const page = (text: string, title = "Prices", clipped = false) =>
  fetchPublicPage.mockResolvedValue({
    kind: "text",
    text,
    title,
    clipped,
    finalUrl: "https://acme.test/prices",
  });
const link = (url = "https://acme.test/prices", syncDaily = true) =>
  knowledge.ingestUrl({ ...ann, url, syncDaily });
const find = (query: string) =>
  memory.searchItems(ann, { query, kind: "document", limit: 5 });
const list = async () =>
  (await knowledge.listKnowledgeSources("ann", 200)).sources;
const documents = () => db.memoryItem.findMany({ where: { kind: "document" } });

describe("files", () => {
  it("are ready and found at once, whatever their format", async () => {
    const docx = zipSync({
      "word/document.xml": strToU8(
        "<w:document><w:body><w:p><w:r><w:t>The lease in Lisbon costs 4200</w:t></w:r></w:p></w:body></w:document>",
      ),
    });
    const source = await upload("Lease.docx", docx);
    expect(source).toMatchObject({
      kind: "file",
      title: "Lease.docx",
      bucketSlug: "general",
      status: "completed",
      error: null,
      sizeBytes: docx.length,
    });
    await upload("notes.md", "# Offsite\n\nWe meet in Porto");
    expect(await find("lisbon lease")).toMatchObject([
      {
        title: "Lease.docx",
        type: "file",
        text: "The lease in Lisbon costs 4200",
      },
    ]);
    expect((await list()).map((row) => [row.title, row.status])).toEqual([
      ["notes.md", "completed"],
      ["Lease.docx", "completed"],
    ]);
  });

  it("say when only the start was kept", async () => {
    const source = await upload("long.txt", "word ".repeat(70_000));
    expect(source).toMatchObject({
      status: "completed",
      error:
        "Too long to keep whole: only the first 300,000 characters were saved.",
    });
  });

  // Names and types come from whoever sends the file, and no limit counts them.
  it("and links keep a short name, however long it was", async () => {
    const name = `${"n".repeat(1_000_000)}.txt`;
    await knowledge.ingestUploadedFile({
      ...ann,
      file: new File(["Porto"], name, { type: `text/${"t".repeat(100_000)}` }),
    });
    page("Pro costs 20 dollars", "t".repeat(1_000_000));
    await link();
    for (const row of await db.knowledgeSource.findMany()) {
      expect(row.title).toHaveLength(200);
      expect(JSON.stringify(row).length).toBeLessThan(2_000);
    }
  });

  it("wait for each other, so that many at once leave connections to others", async () => {
    const open = { now: 0, most: 0 };
    const real = db.$transaction.bind(db);
    const counted = vi
      .spyOn(db, "$transaction")
      .mockImplementation(async (...args: Parameters<typeof real>) => {
        open.most = Math.max(open.most, ++open.now);
        try {
          return await real(...args);
        } finally {
          open.now--;
        }
      });
    try {
      const all = await Promise.all(
        Array.from({ length: 12 }, (_, i) =>
          knowledge.ingestAppContent({
            ...ann,
            title: `Page ${i}`,
            content: `Page ${i} is about Porto`,
            sourceKey: `page:${i}`,
            appType: "notion",
          }),
        ),
      );
      await Promise.all(
        all.map(({ id }) => knowledge.deleteKnowledgeSourceRow("ann", id)),
      );
    } finally {
      counted.mockRestore();
    }
    expect(open.most).toBe(1);
    expect(await documents()).toEqual([]);
  });

  it("leave nothing behind when they can't be read", async () => {
    await expect(
      upload("photo.txt", new Uint8Array([1, 0, 2])),
    ).rejects.toThrow("That file isn't text, so it can't be read.");
    await expect(upload("a.docx", "no")).rejects.toThrow("is damaged");
    expect(await list()).toEqual([]);
    expect(await documents()).toEqual([]);
  });

  it("leave nothing behind when there is no room, and say why", async () => {
    Object.assign(env, { MEMORY_SITE_LIMIT_MB: 0.000001 });
    await expect(upload("a.txt", "one")).rejects.toThrow(
      memory.LIMIT_MESSAGES.site,
    );
    expect(await list()).toEqual([]);
    expect(await documents()).toEqual([]);
  });
});

describe("links", () => {
  it("are read again without writing what is still the same", async () => {
    page("Pro costs 20 dollars");
    const added = await link();
    expect(added).toMatchObject({
      kind: "url",
      status: "completed",
      syncDaily: true,
    });
    const [before] = await documents();

    await knowledge.resyncUrlSource("ann", added.id);
    expect((await documents())[0]!.updatedAt).toEqual(before!.updatedAt);

    page("Pro costs 25 dollars", "New prices");
    const again = await knowledge.resyncUrlSource("ann", added.id);
    expect(again).toMatchObject({ id: added.id, title: "New prices" });
    expect((await find("pro costs")).map((hit) => hit.text)).toEqual([
      "Pro costs 25 dollars",
    ]);
  });

  it("are read daily, also without a HydraDB", async () => {
    page("Pro costs 20 dollars");
    const added = await link();
    const yesterday = new Date(Date.now() - 25 * 60 * 60_000);
    await db.knowledgeSource.update({
      where: { id: added.id },
      data: { lastSyncedAt: yesterday, bucketSlug: "general" },
    });
    page("Pro costs 30 dollars");
    expect(await knowledge.syncDueUrlSources(new Date())).toBe(1);
    expect(await find("30 dollars")).toHaveLength(1);

    await db.knowledgeSource.update({
      where: { id: added.id },
      data: { lastSyncedAt: yesterday },
    });
    fetchPublicPage.mockRejectedValue(new Error("down"));
    expect(await knowledge.syncDueUrlSources(new Date())).toBe(0);
    expect((await list())[0]!.status).toBe("failed");
    // What was read before can still be found.
    expect(await find("30 dollars")).toHaveLength(1);
  });

  it("stay removed, and keep what was changed while the page was read", async () => {
    page("Pro costs 20 dollars");
    const added = await link();
    const during = (change: () => Promise<object>) =>
      fetchPublicPage.mockImplementation(async () => {
        await change();
        return {
          kind: "text",
          text: "Pro costs 25 dollars",
          title: "Prices",
          clipped: false,
          finalUrl: "https://acme.test/prices",
        };
      });

    await db.memoryBucket.create({
      data: {
        instanceId: "ann",
        slug: "sales",
        label: "Sales",
        description: "",
      },
    });
    const { id } = added;
    during(() =>
      db.knowledgeSource.update({
        where: { id },
        data: { bucketSlug: "sales", syncDaily: false },
      }),
    );
    expect(await knowledge.resyncUrlSource("ann", id)).toMatchObject({
      bucketSlug: "sales",
      syncDaily: false,
    });

    during(async () => {
      await knowledge.deleteKnowledgeSourceRow("ann", id);
      return {};
    });
    await expect(knowledge.resyncUrlSource("ann", id)).rejects.toThrow(
      "was removed",
    );
    expect(await list()).toEqual([]);
    expect(await documents()).toEqual([]);
  });

  it("read a PDF behind a link, and say when it can't be read", async () => {
    const at = (content: string) =>
      fetchPublicPage.mockResolvedValue({
        kind: "file",
        file: file("rent.pdf", content),
        fileName: "rent.pdf",
        mimeType: "application/pdf",
        title: "rent.pdf",
        finalUrl: "https://acme.test/rent.pdf",
      });
    const show = "BT /F1 12 Tf 72 700 Td (Rent in Porto is 900) Tj ET";
    at(
      [
        "%PDF-1.4",
        "1 0 obj <</Type/Catalog/Pages 2 0 R>> endobj",
        "2 0 obj <</Type/Pages/Count 1/Kids[3 0 R]>> endobj",
        "3 0 obj <</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>> endobj",
        `4 0 obj <</Length ${show.length}>> stream\n${show}\nendstream endobj`,
        "5 0 obj <</Type/Font/Subtype/Type1/BaseFont/Helvetica>> endobj",
        "trailer <</Root 1 0 R/Size 6>>",
      ].join("\n"),
    );
    expect(await link("https://acme.test/rent.pdf")).toMatchObject({
      status: "completed",
      error: null,
    });
    expect(await find("rent porto")).toMatchObject([
      { type: "file", url: "https://acme.test/rent.pdf" },
    ]);
    at("not a pdf");
    await expect(link("https://acme.test/other.pdf")).rejects.toThrow(
      "That PDF is damaged and couldn't be read.",
    );
  });
});

describe("text from apps", () => {
  const add = (content: string) =>
    knowledge.ingestAppContent({
      ...ann,
      title: "Kickoff notes",
      content,
      sourceKey: "notion:1",
      appType: "Notion",
      sourceUrl: "https://notion.test/1",
    });

  it("replaces itself when it is added again", async () => {
    const first = await add("We start in May");
    const second = await add("We start in June");
    expect(second.id).toBe(first.id);
    expect(second).toMatchObject({
      kind: "app",
      appType: "notion",
      status: "completed",
    });
    expect(await find("start")).toMatchObject([
      {
        type: "notion",
        text: "We start in June",
        url: "https://notion.test/1",
      },
    ]);
  });
});

describe("removing", () => {
  it("takes the text with it, and works when there is none", async () => {
    const source = await upload("a.txt", "Porto");
    await knowledge.deleteKnowledgeSourceRow("ann", source.id);
    expect(await documents()).toEqual([]);
    expect(await list()).toEqual([]);

    // Added while the site had a HydraDB of its own.
    const add = (kind: string, status: string, day: string) =>
      db.knowledgeSource.create({
        data: {
          ...ann,
          kind,
          status,
          title: kind,
          hydraId: `ks_${kind}`,
          bucketSlug: "general",
          createdAt: new Date(day),
        },
      });
    const rows = [
      await add("file", "completed", "2026-10-01"),
      await add("url", "queued", "2026-10-02"),
    ];
    expect(await list()).toMatchObject([
      {
        kind: "url",
        status: "failed",
        error: "Its text isn't saved here. Re-sync it to read the page again.",
      },
      {
        kind: "file",
        status: "failed",
        error: "Its text isn't saved here. Remove it and add it again.",
      },
    ]);
    for (const row of rows) {
      await knowledge.deleteKnowledgeSourceRow("ann", row.id);
    }
    expect(await list()).toEqual([]);
  });
});

describe("a long list", () => {
  it("counts everything, and gives the older ones when asked for more", async () => {
    await upload("Newest.txt", "Here");
    await db.knowledgeSource.createMany({
      data: Array.from({ length: 5 }, (_, n) => ({
        instanceId: "ann",
        kind: "file",
        // The last one failed, and the others have no text here.
        status: n === 4 ? "failed" : "completed",
        title: `Old ${n}`,
        hydraId: `ks_old${n}`,
        bucketSlug: "general",
        createdAt: new Date(Date.UTC(2026, 0, 9 - n)),
      })),
    });
    const titles = async (limit: number) => {
      const { total, failed, sources } = await knowledge.listKnowledgeSources(
        "ann",
        limit,
      );
      expect({ total, failed }).toEqual({ total: 6, failed: 5 });
      return sources.map((source) => source.title);
    };
    expect(await titles(2)).toEqual(["Newest.txt", "Old 0"]);
    expect(await titles(4)).toEqual(["Newest.txt", "Old 0", "Old 1", "Old 2"]);
    expect(await titles(200)).toHaveLength(6);
  });
});
