// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { setLeaving } from "~/lib/leave-page";
import { loadDraft, returnToDraft, saveDraft } from "./chat-draft";

afterEach(() => {
  setLeaving(false);
  sessionStorage.clear();
});

describe("returnToDraft", () => {
  it("puts a message back ahead of what was typed since", () => {
    saveDraft("chat", "typed since");
    returnToDraft("chat", "a question");
    expect(loadDraft("chat")).toBe("a question\n\ntyped since");
  });

  it("doesn't repeat a message sent while the page was leaving", () => {
    saveDraft("chat", "a quest");
    setLeaving(true);
    saveDraft("chat", "");
    returnToDraft("chat", "a question");
    returnToDraft("chat", "a question");
    expect(loadDraft("chat")).toBe("a question");
  });
});
