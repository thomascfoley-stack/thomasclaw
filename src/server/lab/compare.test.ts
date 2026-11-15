import { describe, expect, it } from "vitest";
import type { HydraDetailedResult } from "~/server/clients/hydradb";
import { compareResults, median, outcomeOf } from "./compare";

const result = (
  ids: string[],
  extra: Partial<HydraDetailedResult> = {},
): HydraDetailedResult => ({
  hits: ids.map((chunkId) => ({ chunkId, content: chunkId })),
  paths: [],
  relationCount: 0,
  entities: [],
  extraPassages: 0,
  latencyMs: 100,
  ...extra,
});

describe("compareResults", () => {
  it("counts what both found and what only one did", () => {
    const metrics = compareResults(
      result(["a", "b", "c", "d"], {
        paths: [
          [
            { from: "x", predicate: "p", to: "y" },
            { from: "y", predicate: "q", to: "z" },
          ],
          [{ from: "x", predicate: "p", to: "w" }],
        ],
        relationCount: 7,
        entities: ["x", "y", "z", "w"],
        extraPassages: 2,
        latencyMs: 1400,
      }),
      result(["b", "a", "e"], { latencyMs: 240 }),
    );
    expect(metrics).toMatchObject({
      graphPassages: 4,
      vectorPassages: 3,
      shared: 2,
      onlyGraph: 2,
      onlyVector: 1,
      topSame: false,
      paths: 2,
      maxHops: 2,
      relations: 7,
      entities: 4,
      extraPassages: 2,
      graphMs: 1400,
      vectorMs: 240,
    });
  });

  it("says the top passage matches only when there is one", () => {
    expect(compareResults(result(["a"]), result(["a", "b"])).topSame).toBe(
      true,
    );
    expect(compareResults(result([]), result([])).topSame).toBe(false);
  });

  it("names the outcome without favouring either side", () => {
    expect(outcomeOf({ onlyGraph: 2, onlyVector: 0 })).toBe("graph_more");
    expect(outcomeOf({ onlyGraph: 0, onlyVector: 1 })).toBe("vector_more");
    expect(outcomeOf({ onlyGraph: 1, onlyVector: 1 })).toBe("different");
    expect(outcomeOf({ onlyGraph: 0, onlyVector: 0 })).toBe("same");
  });

  it("takes the median", () => {
    expect(median([])).toBe(0);
    expect(median([5])).toBe(5);
    expect(median([9, 1, 4])).toBe(4);
    expect(median([1, 3, 5, 100])).toBe(4);
  });
});
