import { describe, expect, it } from "vitest";
import { messagePreview } from "./message-preview";

describe("messagePreview", () => {
  it("takes the text, drops tool parts and markdown marks", () => {
    expect(
      messagePreview([
        { type: "tool-schedule", toolCallId: "t" },
        { type: "text", text: "**Done.**\nTomorrow's run is set." },
      ]),
    ).toBe("Done. Tomorrow's run is set.");
  });

  it("leaves out the tags around a scheduled task", () => {
    expect(
      messagePreview([
        {
          type: "text",
          text: "<scheduled-task>\nSummarize my inbox\n</scheduled-task>",
        },
      ]),
    ).toBe("Summarize my inbox");
  });

  it("shortens long text and tolerates anything that isn't parts", () => {
    expect(
      messagePreview([{ type: "text", text: "a".repeat(200) }], 20),
    ).toHaveLength(20);
    expect(messagePreview(null)).toBe("");
    expect(messagePreview("plain")).toBe("");
  });
});
