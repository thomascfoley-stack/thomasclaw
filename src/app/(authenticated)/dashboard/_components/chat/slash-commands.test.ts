import { describe, expect, it } from "vitest";
import { SLASH_COMMANDS, matchSlashCommands } from "./slash-commands";

describe("matchSlashCommands", () => {
  it("lists every shortcut for a bare slash", () => {
    expect(matchSlashCommands("/")).toEqual(SLASH_COMMANDS);
  });

  it("narrows by prefix", () => {
    expect(matchSlashCommands("/re").map((c) => c.name)).toEqual([
      "remember",
      "recall",
    ]);
  });

  it("stays closed for ordinary text and paths", () => {
    expect(matchSlashCommands("hello")).toEqual([]);
    expect(matchSlashCommands("/usr/bin")).toEqual([]);
    expect(matchSlashCommands("/remember this")).toEqual([]);
  });
});
