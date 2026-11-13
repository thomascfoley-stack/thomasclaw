import { describe, expect, it } from "vitest";
import {
  bearerPairingCode,
  codexConnectCommand,
  hashPairingCode,
  mintPairingCode,
} from "./pairing";

describe("pairing codes", () => {
  it("mints a code whose hash is what gets stored", () => {
    const a = mintPairingCode();
    const b = mintPairingCode();
    expect(a.code).toMatch(/^hsc_[A-Za-z0-9_-]{32}$/);
    expect(a.hash).toBe(hashPairingCode(a.code));
    expect(a.hash).not.toContain(a.code);
    expect(a.code).not.toBe(b.code);
  });

  it("reads only our codes from a bearer header", () => {
    const { code } = mintPairingCode();
    expect(bearerPairingCode(`Bearer ${code}`)).toBe(code);
    expect(bearerPairingCode("Bearer office_abc")).toBeNull();
    expect(bearerPairingCode(code)).toBeNull();
    expect(bearerPairingCode(null)).toBeNull();
  });

  it("builds a command that signs in apart from the user's own Codex home", () => {
    const command = codexConnectCommand("https://app.example.com", "hsc_x");
    expect(command).toContain("CODEX_HOME=$H codex login");
    expect(command).toContain(
      'https://app.example.com/api/harness/codex/connect -H "Authorization: Bearer hsc_x"',
    );
    expect(command.endsWith("; rm -rf $H")).toBe(true);
    expect(command).not.toContain("~/.codex");
  });
});
