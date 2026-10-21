import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  chunkWhatsAppText,
  isAllowedWhatsAppSender,
  maskWhatsAppNumber,
  toWhatsAppText,
  verifyWhatsAppHandshake,
  verifyWhatsAppSignature,
} from "./whatsapp";

const SECRET = "test-app-secret-0123456789";

function sign(body: string, secret = SECRET): string {
  return `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
}

describe("verifyWhatsAppSignature", () => {
  const body = '{"object":"whatsapp_business_account","entry":[]}';

  it("accepts Meta's signature over the raw body", () => {
    expect(verifyWhatsAppSignature(body, sign(body), SECRET)).toBe(true);
  });

  it("rejects a signature made with another secret", () => {
    expect(
      verifyWhatsAppSignature(
        body,
        sign(body, "other-secret-abcdefgh"),
        SECRET,
      ),
    ).toBe(false);
  });

  it("rejects a body changed after signing", () => {
    expect(verifyWhatsAppSignature(`${body} `, sign(body), SECRET)).toBe(false);
  });

  it("rejects a missing or malformed header, or no secret", () => {
    expect(verifyWhatsAppSignature(body, null, SECRET)).toBe(false);
    expect(verifyWhatsAppSignature(body, "sha1=abc", SECRET)).toBe(false);
    expect(verifyWhatsAppSignature(body, "sha256=abc", SECRET)).toBe(false);
    expect(verifyWhatsAppSignature(body, sign(body), undefined)).toBe(false);
  });
});

describe("verifyWhatsAppHandshake", () => {
  it("matches only the configured verify token", () => {
    expect(
      verifyWhatsAppHandshake("verify-token-123456", "verify-token-123456"),
    ).toBe(true);
    expect(
      verifyWhatsAppHandshake("verify-token-12345X", "verify-token-123456"),
    ).toBe(false);
    expect(verifyWhatsAppHandshake(null, "verify-token-123456")).toBe(false);
    expect(verifyWhatsAppHandshake("anything", undefined)).toBe(false);
  });
});

describe("isAllowedWhatsAppSender", () => {
  it("answers nobody when the allow-list is empty", () => {
    expect(isAllowedWhatsAppSender("447700900123", undefined)).toBe(false);
    expect(isAllowedWhatsAppSender("447700900123", "")).toBe(false);
  });

  it("matches digits regardless of formatting in the list", () => {
    expect(
      isAllowedWhatsAppSender("447700900123", "+44 7700 900123, 15550001111"),
    ).toBe(true);
    expect(
      isAllowedWhatsAppSender("15550001111", "447700900123,15550001111"),
    ).toBe(true);
    expect(
      isAllowedWhatsAppSender("15550002222", "447700900123,15550001111"),
    ).toBe(false);
  });

  it("never matches an empty sender", () => {
    expect(isAllowedWhatsAppSender("", ",,")).toBe(false);
  });
});

describe("maskWhatsAppNumber", () => {
  it("keeps the country prefix and last three digits", () => {
    expect(maskWhatsAppNumber("447700900123")).toBe("+44 •••• 123");
  });
});

describe("toWhatsAppText", () => {
  it("maps Markdown emphasis and headings to WhatsApp markup", () => {
    expect(toWhatsAppText("## Today\n**Bold** and ~~gone~~")).toBe(
      "*Today*\n*Bold* and ~gone~",
    );
  });

  it("keeps link targets visible as text", () => {
    expect(toWhatsAppText("See [the doc](https://example.com/x)")).toBe(
      "See the doc (https://example.com/x)",
    );
  });
});

describe("chunkWhatsAppText", () => {
  const url = "https://app.example/dashboard";

  it("sends short text as one part", () => {
    expect(chunkWhatsAppText("hello", url)).toEqual(["hello"]);
  });

  it("splits on newlines under the 4096 limit", () => {
    const text = `${"a".repeat(4000)}\n${"b".repeat(200)}`;
    const parts = chunkWhatsAppText(text, url);
    expect(parts).toEqual(["a".repeat(4000), "b".repeat(200)]);
  });

  it("caps at three parts and points to the app for the rest", () => {
    const parts = chunkWhatsAppText("word ".repeat(5000), url);
    expect(parts).toHaveLength(3);
    for (const part of parts) expect(part.length).toBeLessThanOrEqual(4096);
    expect(parts[2]).toContain(`The rest is in the app: ${url}`);
  });
});
