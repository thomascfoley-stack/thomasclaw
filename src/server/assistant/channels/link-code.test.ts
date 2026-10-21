import { describe, expect, it } from "vitest";
import {
  formatLinkCode,
  generateLinkCode,
  hashLinkCode,
  isUnlinkCommand,
  normalizeLinkCode,
  parseLinkCommand,
} from "./link-code";

describe("generateLinkCode", () => {
  it("encodes 40 random bits as 8 Crockford characters", () => {
    expect(generateLinkCode(Buffer.from([0, 0, 0, 0, 0]))).toBe("00000000");
    expect(generateLinkCode(Buffer.from([255, 255, 255, 255, 255]))).toBe(
      "ZZZZZZZZ",
    );
    const code = generateLinkCode();
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{8}$/);
  });
});

describe("normalizeLinkCode", () => {
  it("accepts case, dashes, spaces and Crockford look-alikes", () => {
    expect(normalizeLinkCode("7f3k-9qxa")).toBe("7F3K9QXA");
    expect(normalizeLinkCode(" 7F3K 9QXA ")).toBe("7F3K9QXA");
    expect(normalizeLinkCode("O1LI-ABCD")).toBe("0111ABCD");
  });

  it("rejects wrong lengths and characters outside the alphabet", () => {
    expect(normalizeLinkCode("7F3K9QX")).toBeNull();
    expect(normalizeLinkCode("7F3K9QXAB")).toBeNull();
    expect(normalizeLinkCode("7F3K9QXU")).toBeNull();
  });
});

describe("parseLinkCommand", () => {
  it("reads the code the wa.me button pre-fills", () => {
    expect(parseLinkCommand("LINK 7F3K-9QXA")).toBe("7F3K9QXA");
    expect(parseLinkCommand("  link 7f3k9qxa ")).toBe("7F3K9QXA");
  });

  it("ignores everything that isn't exactly a link command", () => {
    expect(parseLinkCommand("please link 7F3K-9QXA")).toBeNull();
    expect(parseLinkCommand("LINK")).toBeNull();
    expect(parseLinkCommand("link my calendar to gmail")).toBeNull();
  });
});

describe("isUnlinkCommand", () => {
  it("matches only the whole-message opt-out words", () => {
    expect(isUnlinkCommand("UNLINK")).toBe(true);
    expect(isUnlinkCommand(" stop ")).toBe(true);
    expect(isUnlinkCommand("stop the meeting reminder")).toBe(false);
  });
});

describe("hashLinkCode", () => {
  it("binds the hash to the channel kind", () => {
    expect(hashLinkCode("whatsapp", "7F3K9QXA")).not.toBe(
      hashLinkCode("signal", "7F3K9QXA"),
    );
    expect(hashLinkCode("whatsapp", "7F3K9QXA")).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("formatLinkCode", () => {
  it("shows the code in two groups", () => {
    expect(formatLinkCode("7F3K9QXA")).toBe("7F3K-9QXA");
  });
});
