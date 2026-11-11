import { describe, expect, it } from "vitest";
import { applyOrder, moveAgent, sortAgents } from "./agent-order";

const agent = (id: string, title: string, agentOrder: number | null) => ({
  id,
  title,
  agentOrder,
});

describe("sortAgents", () => {
  it("is alphabetical until the user places anything", () => {
    const sorted = sortAgents([
      agent("1", "Lena", null),
      agent("2", "Bo", null),
      agent("3", "Jim", null),
    ]);
    expect(sorted.map((a) => a.title)).toEqual(["Bo", "Jim", "Lena"]);
  });

  it("puts placed agents first, new ones after by name", () => {
    const sorted = sortAgents([
      agent("1", "Zed", null),
      agent("2", "Lena", 1),
      agent("3", "Ada", null),
      agent("4", "Jim", 0),
    ]);
    expect(sorted.map((a) => a.title)).toEqual(["Jim", "Lena", "Ada", "Zed"]);
  });
});

describe("applyOrder", () => {
  it("follows the dragged order and keeps agents it doesn't name", () => {
    const agents = [
      agent("a", "Ada", 0),
      agent("b", "Bo", 1),
      agent("c", "Cy", 2),
    ];
    expect(applyOrder(agents, ["b", "gone", "a"]).map((a) => a.id)).toEqual([
      "b",
      "a",
      "c",
    ]);
  });
});

describe("moveAgent", () => {
  it("moves one step and stops at the ends", () => {
    expect(moveAgent(["a", "b", "c"], "b", -1)).toEqual(["b", "a", "c"]);
    expect(moveAgent(["a", "b", "c"], "b", 1)).toEqual(["a", "c", "b"]);
    expect(moveAgent(["a", "b", "c"], "a", -1)).toBeNull();
    expect(moveAgent(["a", "b", "c"], "c", 1)).toBeNull();
    expect(moveAgent(["a", "b", "c"], "x", 1)).toBeNull();
  });
});
