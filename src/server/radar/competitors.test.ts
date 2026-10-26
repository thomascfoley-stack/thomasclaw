import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/server/clients/db", async () => ({
  db: (await import("./testing/fake-db")).fakeDb,
}));

import { RADAR_COMPETITORS } from "./config";
import {
  addCompetitor,
  competitorNameFromUniversalName,
  competitorSlugFromName,
  normalizeAliases,
  seedCompetitors,
  setCompetitorActive,
  updateCompetitor,
} from "./competitors";
import { fakeDb } from "./testing/fake-db";

beforeEach(() => {
  fakeDb.reset();
});

function row(slug: string) {
  const found = fakeDb.tables.radarCompetitor.find((c) => c.slug === slug);
  if (!found) throw new Error(`no competitor ${slug}`);
  return found;
}

describe("seedCompetitors", () => {
  it("inserts the config list once and never touches rows the table owns", async () => {
    fakeDb.seed("radarCompetitor", {
      slug: "vespa",
      name: "Vespa",
      linkedinUrl: "https://www.linkedin.com/company/vespa-ai",
      linkedinUniversalName: "vespa-ai",
      aliases: ["vespa"],
      source: "manual",
    });
    fakeDb.seed("radarCompetitor", {
      slug: "pinecone",
      name: "Pinecone (renamed)",
      linkedinUrl: "https://www.linkedin.com/company/pinecone-io",
      linkedinUniversalName: "pinecone-io",
      aliases: ["pinecone"],
      active: false,
    });
    expect(await seedCompetitors()).toBe(RADAR_COMPETITORS.length - 1);
    expect(await seedCompetitors()).toBe(0);
    expect(fakeDb.tables.radarCompetitor).toHaveLength(
      RADAR_COMPETITORS.length + 1,
    );
    expect(row("vespa").active).toBe(true);
    expect(row("pinecone")).toMatchObject({
      name: "Pinecone (renamed)",
      active: false,
    });
  });
});

describe("pure helpers", () => {
  it("derives slugs and default names", () => {
    expect(competitorSlugFromName("Zilliz (Milvus)")).toBe("zilliz-milvus");
    expect(competitorSlugFromName("  Élastic   Search! ")).toBe(
      "elastic-search",
    );
    expect(competitorSlugFromName("***")).toBe("competitor");
    expect(competitorNameFromUniversalName("pinecone-io")).toBe("Pinecone Io");
  });

  it("normalizes aliases: lower-case, the name first, deduplicated", () => {
    expect(normalizeAliases([" Milvus ", "milvus", "", "Zilliz Cloud"], "Zilliz"))
      .toEqual(["zilliz", "milvus", "zilliz cloud"]);
  });
});

describe("addCompetitor", () => {
  const add = (overrides: Partial<Parameters<typeof addCompetitor>[0]> = {}) =>
    addCompetitor({
      linkedinUrl: "linkedin.com/company/vespa-ai/",
      name: null,
      aliases: ["Vespa"],
      notes: null,
      source: "manual",
      actorEmail: "thomas@hydradb.com",
      ...overrides,
    });

  it("creates a row from a lenient company URL with a derived slug and name", async () => {
    const res = await add();
    expect(res).toMatchObject({ ok: true, kind: "created", slug: "vespa-ai" });
    expect(row("vespa-ai")).toMatchObject({
      name: "Vespa Ai",
      linkedinUrl: "https://www.linkedin.com/company/vespa-ai",
      linkedinUniversalName: "vespa-ai",
      aliases: ["vespa ai", "vespa"],
      active: true,
      source: "manual",
      addedByEmail: "thomas@hydradb.com",
    });
  });

  it("rejects a non-company URL", async () => {
    expect(await add({ linkedinUrl: "https://www.linkedin.com/in/someone" }))
      .toMatchObject({ ok: false, code: "BAD_REQUEST" });
    expect(fakeDb.tables.radarCompetitor).toHaveLength(0);
  });

  it("is a CONFLICT for an active competitor on the same page and resumes a paused one", async () => {
    expect(await add({ name: "Vespa" })).toMatchObject({ ok: true });
    expect(await add()).toMatchObject({ ok: false, code: "CONFLICT" });
    const id = row("vespa").id as string;
    expect(
      await setCompetitorActive(id, false, "thomas@hydradb.com"),
    ).toMatchObject({ ok: true, changed: true });
    expect(row("vespa")).toMatchObject({
      active: false,
      pausedByEmail: "thomas@hydradb.com",
    });
    expect(await add({ name: "Something Else" })).toMatchObject({
      ok: true,
      kind: "resumed",
      id,
      name: "Vespa",
    });
    expect(row("vespa")).toMatchObject({ active: true, pausedAt: null });
    expect(fakeDb.tables.radarCompetitor).toHaveLength(1);
  });

  it("suffixes a taken slug", async () => {
    await add({ name: "Vespa" });
    const res = await add({
      linkedinUrl: "https://www.linkedin.com/company/vespa-other",
      name: "Vespa",
    });
    expect(res).toMatchObject({ ok: true, slug: "vespa-2" });
  });
});

describe("updateCompetitor", () => {
  it("renames, re-derives the name alias and reports no-op edits", async () => {
    const created = await addCompetitor({
      linkedinUrl: "https://www.linkedin.com/company/vespa-ai",
      name: "Vespa",
      aliases: [],
      notes: null,
      source: "agent",
      actorEmail: null,
    });
    if (!created.ok) throw new Error("setup");
    expect(
      await updateCompetitor(created.id, { name: "Vespa.ai", notes: "search" }),
    ).toMatchObject({ ok: true, changed: true, name: "Vespa.ai" });
    // The old name stays an alias: posts and positions still use it.
    expect(row("vespa")).toMatchObject({
      name: "Vespa.ai",
      aliases: ["vespa.ai", "vespa"],
      notes: "search",
    });
    expect(
      await updateCompetitor(created.id, { name: "Vespa.ai", notes: "search" }),
    ).toMatchObject({ ok: true, changed: false });
    expect(await updateCompetitor("missing", { name: "x" })).toMatchObject({
      ok: false,
      code: "NOT_FOUND",
    });
  });
});
