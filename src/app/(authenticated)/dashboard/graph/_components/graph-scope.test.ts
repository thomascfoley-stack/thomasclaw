import { describe, expect, it } from "vitest";
import {
  graphScopeParam,
  graphScopeQuery,
  parseGraphScope,
} from "./graph-scope";

describe("graph scope", () => {
  it("defaults to the user's own graph", () => {
    expect(parseGraphScope(null)).toEqual({ kind: "me" });
    expect(parseGraphScope(undefined)).toEqual({ kind: "me" });
    expect(parseGraphScope("")).toEqual({ kind: "me" });
    expect(parseGraphScope("me")).toEqual({ kind: "me" });
    expect(parseGraphScope("company")).toEqual({ kind: "me" });
  });

  it("reads a space scope", () => {
    expect(parseGraphScope("space:cmabc123")).toEqual({
      kind: "space",
      spaceId: "cmabc123",
    });
  });

  it("falls back to the user's own graph on a malformed space id", () => {
    expect(parseGraphScope("space:")).toEqual({ kind: "me" });
    expect(parseGraphScope("space:a/b")).toEqual({ kind: "me" });
    expect(parseGraphScope("space:a b")).toEqual({ kind: "me" });
    expect(parseGraphScope(`space:${"a".repeat(101)}`)).toEqual({ kind: "me" });
    expect(parseGraphScope("SPACE:abc")).toEqual({ kind: "me" });
  });

  it("round-trips through the parameter", () => {
    const scope = { kind: "space", spaceId: "cm_9-x" } as const;
    expect(graphScopeParam(scope)).toBe("space:cm_9-x");
    expect(parseGraphScope(graphScopeParam(scope))).toEqual(scope);
    expect(graphScopeParam({ kind: "me" })).toBe("me");
  });

  it("writes the scope into the query string", () => {
    expect(graphScopeQuery("", { kind: "space", spaceId: "s1" })).toBe(
      "scope=space%3As1",
    );
    expect(
      graphScopeQuery("view=memories&x=1", { kind: "space", spaceId: "s1" }),
    ).toBe("x=1&scope=space%3As1");
    expect(graphScopeQuery("scope=space%3As1&x=1", { kind: "me" })).toBe("x=1");
    expect(graphScopeQuery("view=memories", { kind: "me" })).toBe(
      "view=memories",
    );
  });
});
