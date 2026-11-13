import { describe, expect, it } from "vitest";
import { MAX_CODEX_AUTH_BYTES, parseCodexAuth } from "./codex-auth";

function idToken(claims: Record<string, string>): string {
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none" })}.${part(claims)}.sig`;
}

const file = (tokens: object, extra: object = {}) =>
  JSON.stringify({
    auth_mode: "chatgpt",
    OPENAI_API_KEY: null,
    tokens,
    ...extra,
  });

describe("parseCodexAuth", () => {
  it("accepts a ChatGPT sign-in and reads the account", () => {
    const result = parseCodexAuth(
      file(
        {
          id_token: idToken({ email: "dev@example.com" }),
          access_token: "a",
          refresh_token: "r",
          account_id: "acct",
        },
        { last_refresh: "2026-11-13T00:00:00Z" },
      ),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.account).toBe("dev@example.com");
    expect(JSON.parse(result.json)).toMatchObject({
      auth_mode: "chatgpt",
      last_refresh: "2026-11-13T00:00:00Z",
      tokens: { refresh_token: "r", account_id: "acct" },
    });
  });

  it("connects without an account when the id token can't be read", () => {
    const result = parseCodexAuth(
      file({ id_token: "garbage", access_token: "a", refresh_token: "r" }),
    );
    expect(result).toMatchObject({ ok: true, account: null });
  });

  it("refuses an API-key login", () => {
    const result = parseCodexAuth(
      JSON.stringify({ OPENAI_API_KEY: "sk-test", tokens: null }),
    );
    expect(result.ok).toBe(false);
  });

  it("refuses text that isn't JSON and oversized bodies", () => {
    expect(parseCodexAuth("not json").ok).toBe(false);
    expect(parseCodexAuth("x".repeat(MAX_CODEX_AUTH_BYTES + 1)).ok).toBe(false);
  });
});
