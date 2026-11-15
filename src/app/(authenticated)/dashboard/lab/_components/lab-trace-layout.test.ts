import { describe, expect, it } from "vitest";
import {
  MAX_ROWS,
  QUESTION_ID,
  traceLayout,
  type TraceStep,
} from "./lab-trace-layout";

const step = (from: string, to: string, predicate = "p"): TraceStep => ({
  from,
  predicate,
  to,
});

describe("traceLayout", () => {
  it("puts landed-on entities next to the question and each hop further out", () => {
    const layout = traceLayout([
      [step("priya", "atlas", "leads"), step("atlas", "hydradb", "uses")],
      [step("atlas", "lisbon", "based in")],
    ]);
    const columnOf = (id: string) =>
      layout.nodes.find((n) => n.id === id)?.column;
    expect(columnOf(QUESTION_ID)).toBe(0);
    expect(columnOf("priya")).toBe(1);
    expect(columnOf("atlas")).toBe(1);
    expect(columnOf("hydradb")).toBe(2);
    expect(columnOf("lisbon")).toBe(2);
    expect(layout.columns).toBe(3);
  });

  it("links the question to what it landed on, and never twice", () => {
    const layout = traceLayout([
      [step("a", "b")],
      [step("a", "b")],
      [step("a", "c")],
    ]);
    expect(layout.edges.map((e) => e.id).sort()).toEqual([
      `${QUESTION_ID}>a`,
      "a>b",
      "a>c",
    ]);
  });

  it("draws left to right, further hops further right", () => {
    const layout = traceLayout([[step("a", "b"), step("b", "c")]]);
    const x = (id: string) => layout.nodes.find((n) => n.id === id)!.x;
    expect(x(QUESTION_ID)).toBeLessThan(x("a"));
    expect(x("a")).toBeLessThan(x("b"));
    expect(x("b")).toBeLessThan(x("c"));
  });

  it("caps a crowded column and says how many it left out", () => {
    const many = Array.from({ length: MAX_ROWS + 4 }, (_, i) => [
      step("hub", `leaf-${i}`),
    ]);
    const layout = traceLayout(many);
    expect(layout.nodes.filter((n) => n.column === 2)).toHaveLength(MAX_ROWS);
    expect(layout.hidden).toBe(4);
    expect(layout.edges.every((e) => e.to !== "leaf-12")).toBe(true);
  });

  it("is just the question when nothing was followed", () => {
    const layout = traceLayout([]);
    expect(layout.nodes).toHaveLength(1);
    expect(layout.edges).toHaveLength(0);
  });
});
