import { beforeEach, describe, expect, it, vi } from "vitest";

const hydra = vi.hoisted(() => ({
  configured: true,
  ingest: vi.fn(),
  query: vi.fn(),
}));
vi.mock("~/server/clients/hydradb", () => ({
  isHydraConfigured: () => hydra.configured,
  hydraCollectionFor: (instanceId: string) => `col_${instanceId}`,
  hydraIngestMemories: hydra.ingest,
  hydraQuery: hydra.query,
}));

import { mergeRecall, recallFromHydra, rememberInHydra } from "./hydra-memory";

beforeEach(() => {
  hydra.configured = true;
  hydra.ingest.mockReset();
  hydra.query.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("rememberInHydra", () => {
  it("ingests into the instance's own collection and reports the saved count", async () => {
    hydra.ingest.mockResolvedValueOnce({
      saved: 2,
      ids: ["a", "b"],
      errors: [],
    });
    const saved = await rememberInHydra("inst-1", ["x", "y"], { infer: true });
    expect(saved).toBe(2);
    expect(hydra.ingest).toHaveBeenCalledWith({
      texts: ["x", "y"],
      collection: "col_inst-1",
      infer: true,
    });
  });

  it("is a no-op when HydraDB is not configured", async () => {
    hydra.configured = false;
    expect(await rememberInHydra("inst-1", ["x"])).toBe(0);
    expect(hydra.ingest).not.toHaveBeenCalled();
  });

  it("swallows transport failures instead of failing the caller", async () => {
    hydra.ingest.mockRejectedValueOnce(new Error("boom"));
    expect(await rememberInHydra("inst-1", ["x"])).toBe(0);
  });
});

describe("recallFromHydra", () => {
  it("queries memories in fast mode scoped to the instance", async () => {
    hydra.query.mockResolvedValueOnce({
      hits: [{ content: "likes dark mode", relevance: 0.9, title: "t" }],
    });
    const hits = await recallFromHydra("inst-1", "preferences", 5);
    expect(hits).toEqual([{ content: "likes dark mode", relevance: 0.9 }]);
    expect(hydra.query).toHaveBeenCalledWith({
      query: "preferences",
      type: "memory",
      maxResults: 5,
      collection: "col_inst-1",
      mode: "fast",
    });
  });

  it("returns nothing on failure or when unconfigured", async () => {
    hydra.query.mockRejectedValueOnce(new Error("down"));
    expect(await recallFromHydra("inst-1", "q", 5)).toEqual([]);
    hydra.configured = false;
    expect(await recallFromHydra("inst-1", "q", 5)).toEqual([]);
    expect(hydra.query).toHaveBeenCalledTimes(1);
  });
});

describe("mergeRecall", () => {
  it("keeps primary order, drops near-duplicates, and caps the total", () => {
    expect(
      mergeRecall(
        ["User prefers dark mode", "Deploys on Vercel"],
        ["user prefers  dark mode", "Works at HydraDB", "Uses pnpm"],
        4,
      ),
    ).toEqual([
      "User prefers dark mode",
      "Deploys on Vercel",
      "Works at HydraDB",
      "Uses pnpm",
    ]);
  });

  it("ignores blank entries", () => {
    expect(mergeRecall(["", "  "], ["a"], 3)).toEqual(["a"]);
  });
});
