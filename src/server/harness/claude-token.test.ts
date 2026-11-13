import { describe, expect, it } from "vitest";
import { parseClaudeCodeToken, tokenHint } from "./claude-token";

const BODY = "Ab3_-".repeat(20);
const TOKEN = `sk-ant-oat01-${BODY}`;

describe("parseClaudeCodeToken", () => {
  it("accepts the token as printed", () => {
    expect(parseClaudeCodeToken(TOKEN)).toEqual({ ok: true, token: TOKEN });
  });

  it("joins a token the terminal wrapped", () => {
    const wrapped = `${TOKEN.slice(0, 40)}\n  ${TOKEN.slice(40)}\n`;
    expect(parseClaudeCodeToken(wrapped)).toEqual({ ok: true, token: TOKEN });
  });

  it("takes the token out of a pasted export line", () => {
    expect(
      parseClaudeCodeToken(`export CLAUDE_CODE_OAUTH_TOKEN="${TOKEN}"`),
    ).toEqual({ ok: true, token: TOKEN });
  });

  it("points an API key at the API key card", () => {
    const result = parseClaudeCodeToken(`sk-ant-api03-${BODY}`);
    expect(result.ok).toBe(false);
    expect(result.ok ? "" : result.reason).toContain("API key");
  });

  it("rejects anything else", () => {
    expect(parseClaudeCodeToken("hello").ok).toBe(false);
    expect(parseClaudeCodeToken("   ").ok).toBe(false);
    expect(parseClaudeCodeToken("sk-ant-oat01-short").ok).toBe(false);
  });

  it("hints with the last four characters only", () => {
    expect(tokenHint(TOKEN)).toBe(`…${TOKEN.slice(-4)}`);
  });
});
