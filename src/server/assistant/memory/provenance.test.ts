import { describe, expect, it } from "vitest";
import { provenanceTags, readProvenance } from "./provenance";

describe("memory provenance", () => {
  it("writes who authorized the item, from where and when", () => {
    expect(
      provenanceTags({
        userId: "user_a",
        at: new Date("2026-10-21T10:00:00Z"),
      }),
    ).toEqual({
      origin: "assistant",
      source: "assistant_page",
      authorized_by: "user_a",
      authorized_at: "2026-10-21T10:00:00.000Z",
    });
    expect(
      provenanceTags({
        userId: "user_a",
        at: new Date("2026-10-21T10:00:00Z"),
        correctedAt: new Date("2026-10-21T11:00:00Z"),
      }).corrected_at,
    ).toBe("2026-10-21T11:00:00.000Z");
  });

  it("reads provenance back only when every field is present and the caller authorized it", () => {
    const tags = provenanceTags({
      userId: "user_a",
      at: new Date("2026-10-21T10:00:00Z"),
    });
    expect(readProvenance({ ...tags, bucket: "general" }, "user_a")).toEqual({
      origin: "assistant",
      source: "assistant_page",
      authorizedBy: "user_a",
      authorizedAt: "2026-10-21T10:00:00.000Z",
      correctedAt: null,
    });
    expect(readProvenance({ ...tags }, "user_b")).toBeNull();
    expect(readProvenance({ bucket: "general" }, "user_a")).toBeNull();
    expect(readProvenance(undefined, "user_a")).toBeNull();
    expect(readProvenance({ ...tags, origin: "chat" }, "user_a")).toBeNull();
    expect(
      readProvenance({ ...tags, authorized_at: "yesterday" }, "user_a"),
    ).toBeNull();
    // A prefix on the id or a substring in the text proves nothing.
    expect(readProvenance({ source: "assistant_page" }, "user_a")).toBeNull();
  });
});
