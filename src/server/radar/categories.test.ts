import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/server/clients/db", async () => ({
  db: (await import("./testing/fake-db")).fakeDb,
}));

import {
  categoriesByCompetitor,
  competitorSlugsInCategory,
  deleteCategory,
  listCategories,
  setCompetitorCategories,
  upsertCategory,
} from "./categories";
import { addCompetitor } from "./competitors";
import { fakeDb } from "./testing/fake-db";

beforeEach(() => {
  fakeDb.reset();
});

async function competitor(name: string, universalName: string) {
  const res = await addCompetitor({
    linkedinUrl: `https://www.linkedin.com/company/${universalName}`,
    name,
    aliases: [],
    notes: null,
    source: "manual",
    actorEmail: null,
  });
  if (!res.ok) throw new Error(res.message);
  return res;
}

async function category(label: string) {
  const res = await upsertCategory({
    id: null,
    label,
    description: null,
    color: "chart-2",
    actorEmail: "thomas@hydradb.com",
  });
  if (!res.ok) throw new Error(res.message);
  return res;
}

describe("upsertCategory", () => {
  it("creates with a slug from the label and refuses a duplicate label", async () => {
    const created = await category("Graph Database");
    expect(created).toMatchObject({ slug: "graph-database", created: true });
    expect(
      await upsertCategory({
        id: null,
        label: " graph  database ",
        description: null,
        color: null,
        actorEmail: null,
      }),
    ).toMatchObject({ ok: false, code: "CONFLICT" });
    expect(
      await upsertCategory({
        id: null,
        label: "   ",
        description: null,
        color: null,
        actorEmail: null,
      }),
    ).toMatchObject({ ok: false, code: "BAD_REQUEST" });
  });

  it("edits the label and colour, keeps the slug, and bumps its competitors", async () => {
    const cat = await category("Memory Company");
    const neo = await competitor("Neo4j", "neo4j");
    await setCompetitorCategories(neo.id, [cat.id]);
    const before = fakeDb.tables.radarCompetitor[0]?.updatedAt;
    await new Promise((r) => setTimeout(r, 2));
    expect(
      await upsertCategory({
        id: cat.id,
        label: "Memory Layer",
        description: "Agent memory vendors",
        color: "chart-4",
        actorEmail: null,
      }),
    ).toMatchObject({ ok: true, slug: "memory-company", created: false });
    expect(fakeDb.tables.radarCategory[0]).toMatchObject({
      label: "Memory Layer",
      description: "Agent memory vendors",
      color: "chart-4",
    });
    expect(fakeDb.tables.radarCompetitor[0]?.updatedAt).not.toEqual(before);
    expect(
      await upsertCategory({
        id: "missing",
        label: "x",
        description: null,
        color: null,
        actorEmail: null,
      }),
    ).toMatchObject({ ok: false, code: "NOT_FOUND" });
  });
});

describe("competitor categories", () => {
  it("sets, lists, filters by and detaches on delete", async () => {
    const graph = await category("Graph Database");
    const memory = await category("Memory Company");
    const neo = await competitor("Neo4j", "neo4j");
    const mem0 = await competitor("Mem0", "mem0");
    expect(await setCompetitorCategories(neo.id, [graph.id, "missing"])).toBe(
      true,
    );
    expect(await setCompetitorCategories(neo.id, [graph.id])).toBe(false);
    await setCompetitorCategories(mem0.id, [memory.id, graph.id]);

    const byCompetitor = await categoriesByCompetitor();
    expect(byCompetitor.get(neo.id)?.map((c) => c.label)).toEqual([
      "Graph Database",
    ]);
    expect(byCompetitor.get(mem0.id)?.map((c) => c.label)).toEqual([
      "Graph Database",
      "Memory Company",
    ]);
    expect(
      (await listCategories()).map((c) => [c.label, c.competitorCount]),
    ).toEqual([
      ["Graph Database", 2],
      ["Memory Company", 1],
    ]);
    expect((await competitorSlugsInCategory("graph-database"))?.sort()).toEqual(
      ["mem0", "neo4j"],
    );
    expect(await competitorSlugsInCategory("nope")).toBeNull();

    await setCompetitorCategories(mem0.id, [memory.id]);
    expect(await competitorSlugsInCategory("graph-database")).toEqual(["neo4j"]);

    expect(await deleteCategory(graph.id)).toMatchObject({
      ok: true,
      label: "Graph Database",
    });
    expect(fakeDb.tables.radarCategory).toHaveLength(1);
    expect(fakeDb.tables.radarCompetitorCategory).toHaveLength(1);
    expect(await competitorSlugsInCategory("graph-database")).toBeNull();
    expect(await deleteCategory(graph.id)).toMatchObject({
      ok: false,
      code: "NOT_FOUND",
    });
  });
});
