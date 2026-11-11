import { describe, expect, it } from "vitest";
import {
  matchAgent,
  parseAgentMessage,
  wrapAgentMessage,
} from "./agent-directory";

const agents = [
  { id: "c1", title: "SDR" },
  { id: "c2", title: "SDR research" },
  { id: "c3", title: "Chief of staff" },
];

describe("matchAgent", () => {
  it("matches an id, then an exact name before a partial one", () => {
    expect(matchAgent("c3", agents)).toMatchObject({ agent: { id: "c3" } });
    expect(matchAgent("sdr", agents)).toMatchObject({ agent: { id: "c1" } });
    expect(matchAgent("chief", agents)).toMatchObject({ agent: { id: "c3" } });
  });

  it("reports several partial hits instead of guessing", () => {
    expect(matchAgent("sd", agents)).toEqual({
      kind: "ambiguous",
      titles: ["SDR", "SDR research"],
    });
  });

  it("finds nothing for an unknown or empty name", () => {
    expect(matchAgent("legal", agents)).toEqual({ kind: "none" });
    expect(matchAgent("  ", agents)).toEqual({ kind: "none" });
  });
});

describe("agent messages", () => {
  it("round-trips who asked and what", () => {
    const wrapped = wrapAgentMessage("SDR", "Who owns Acme?\nBe brief.");
    expect(parseAgentMessage(wrapped)).toEqual({
      from: "SDR",
      text: "Who owns Acme?\nBe brief.",
    });
  });

  it("keeps a hostile name from breaking out of the tag", () => {
    const wrapped = wrapAgentMessage('x"><evil>', "hi");
    expect(parseAgentMessage(wrapped)?.text).toBe("hi");
    expect(wrapped).not.toContain("<evil>");
  });

  it("leaves ordinary user text alone", () => {
    expect(parseAgentMessage("hello there")).toBeNull();
  });
});
