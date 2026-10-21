import { describe, expect, it } from "vitest";
import { messageExcerpt, PREP_EXCERPT_CHARS } from "./mail-text";

const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64url");

describe("messageExcerpt", () => {
  it("decodes nested text/plain parts and ignores HTML parts", () => {
    expect(
      messageExcerpt({
        labelIds: [],
        payload: {
          mimeType: "multipart/mixed",
          headers: [],
          parts: [
            {
              mimeType: "multipart/alternative",
              parts: [
                { mimeType: "text/html", body: { data: b64("<b>no</b>") } },
                {
                  mimeType: "text/plain",
                  body: { data: b64("Hello\n\nthere") },
                },
              ],
            },
          ],
        },
      }),
    ).toBe("Hello there");
  });

  it("prefers Composio's processed text, then falls back to the snippet", () => {
    expect(
      messageExcerpt({
        labelIds: [],
        messageText: "  processed\ttext ",
        snippet: "snip",
      }),
    ).toBe("processed text");
    expect(messageExcerpt({ labelIds: [], snippet: "snip" })).toBe("snip");
    expect(messageExcerpt({ labelIds: [] })).toBe("");
  });

  it("bounds the excerpt and strips control characters and lone surrogates", () => {
    const text = "a\u0000b\uD800c " + "x".repeat(5000);
    const excerpt = messageExcerpt({ labelIds: [], messageText: text });
    expect(excerpt.length).toBe(PREP_EXCERPT_CHARS);
    expect(excerpt.startsWith("a b�c x")).toBe(true);
  });
});
