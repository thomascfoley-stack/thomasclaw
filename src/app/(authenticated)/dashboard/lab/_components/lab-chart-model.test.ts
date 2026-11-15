import { describe, expect, it } from "vitest";
import {
  chartModel,
  chartPoints,
  tickLabel,
  timePosition,
  type ChartRow,
} from "./lab-chart-model";

const row = (id: string, extra: Partial<ChartRow> = {}): ChartRow => ({
  id,
  graphMs: 1400,
  vectorMs: 200,
  graphPassages: 8,
  vectorPassages: 8,
  relations: 12,
  paths: 4,
  ...extra,
});

describe("chart model", () => {
  it("turns one comparison into a point per way of searching", () => {
    expect(chartPoints([row("a")])).toEqual([
      {
        id: "a",
        mode: "graph",
        ms: 1400,
        context: 20,
        passages: 8,
        relations: 12,
      },
      {
        id: "a",
        mode: "vector",
        ms: 200,
        context: 8,
        passages: 8,
        relations: 0,
      },
    ]);
  });

  it("takes each side's median, time and context apart", () => {
    const model = chartModel([
      row("a", { graphMs: 1000, relations: 2 }),
      row("b", { graphMs: 2000, relations: 12 }),
      row("c", { graphMs: 9000, relations: 22 }),
    ]);
    expect(model.medians.graph).toEqual({ ms: 2000, context: 20 });
    expect(model.medians.vector).toEqual({ ms: 200, context: 8 });
  });

  it("ends both axes on round values outside the data", () => {
    const model = chartModel([row("a", { graphMs: 3400, vectorMs: 140 })]);
    expect(model.xMin).toBe(100);
    expect(model.xMax).toBe(5000);
    expect(model.xTicks).toEqual([100, 200, 500, 1000, 2000, 5000]);
    expect(model.yMax).toBe(20);
    expect(model.yTicks).toEqual([0, 5, 10, 15, 20]);
  });

  it("has no medians and a default frame with nothing logged", () => {
    const model = chartModel([]);
    expect(model.points).toEqual([]);
    expect(model.medians).toEqual({ graph: null, vector: null });
    expect(model.xMin).toBeLessThan(model.xMax);
    expect(model.yMax).toBeGreaterThan(0);
  });

  it("places time on a log scale", () => {
    expect(timePosition(100, 100, 10_000)).toBeCloseTo(0);
    expect(timePosition(1000, 100, 10_000)).toBeCloseTo(0.5);
    expect(timePosition(10_000, 100, 10_000)).toBeCloseTo(1);
    expect(timePosition(5, 100, 10_000)).toBe(0);
    expect(tickLabel(200)).toBe("200 ms");
    expect(tickLabel(2000)).toBe("2 s");
  });
});
