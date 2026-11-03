import { describe, expect, it, vi } from "vitest";

vi.mock("~/server/clients/db", () => ({ db: {} }));

import { persistedToolOutput, withoutImageData } from "./step-parts";

describe("persistedToolOutput", () => {
  it("drops image bytes and keeps the text and media type", () => {
    const persisted = persistedToolOutput({
      text: "Screenshot is 473x1024.",
      images: [{ mediaType: "image/jpeg", data: "aGVsbG8=" }],
    });
    expect(persisted).toEqual({
      text: "Screenshot is 473x1024.",
      images: [{ mediaType: "image/jpeg", omitted: true }],
    });
  });

  it("leaves outputs without images unchanged", () => {
    const output = { successful: true, data: { id: "msg_1" } };
    expect(persistedToolOutput(output)).toEqual(output);
    expect(withoutImageData({ text: "Tapped.", images: [] })).toEqual({
      text: "Tapped.",
      images: [],
    });
  });

  it("still saves a non-record output as {}", () => {
    expect(persistedToolOutput([{ type: "text", text: "lost" }])).toEqual({});
  });
});
