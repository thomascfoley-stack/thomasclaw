// The token `claude setup-token` prints: a long-lived OAuth token for the
// user's own Claude plan. Terminals wrap it and people paste it with the
// `export` line, so this cleans the paste before checking its shape.
const TOKEN_SHAPE = /^sk-ant-oat\d{2}-[A-Za-z0-9_-]{20,}$/;

export type ClaudeTokenResult =
  | { ok: true; token: string }
  | { ok: false; reason: string };

export function parseClaudeCodeToken(raw: string): ClaudeTokenResult {
  const token = raw
    .replace(/\s+/g, "")
    .replace(/^(?:export)?CLAUDE_CODE_OAUTH_TOKEN=/, "")
    .replace(/^["']|["']$/g, "");
  if (!token) return { ok: false, reason: "Paste the token." };
  if (token.startsWith("sk-ant-api")) {
    return {
      ok: false,
      reason:
        "That is an Anthropic API key, not a Claude Code token. Add it under Anthropic API key instead.",
    };
  }
  if (!TOKEN_SHAPE.test(token)) {
    return {
      ok: false,
      reason:
        "That doesn't look like a Claude Code token. Run claude setup-token and paste the line that starts with sk-ant-oat.",
    };
  }
  return { ok: true, token };
}

export function tokenHint(token: string): string {
  return `…${token.slice(-4)}`;
}
