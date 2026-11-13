import { codexAuthFile, codexIdClaims } from "./codex-auth.schema";

export const MAX_CODEX_AUTH_BYTES = 64 * 1024;

export type CodexAuthResult =
  | { ok: true; json: string; account: string | null }
  | { ok: false; reason: string };

function emailFromIdToken(idToken: string | undefined): string | null {
  const payload = idToken?.split(".")[1];
  if (!payload) return null;
  try {
    const claims = codexIdClaims.safeParse(
      JSON.parse(Buffer.from(payload, "base64url").toString("utf8")),
    );
    return claims.success ? (claims.data.email ?? null) : null;
  } catch {
    return null;
  }
}

// Accepts only a ChatGPT sign-in: a file from an API-key login has no tokens
// and belongs under a custom model instead.
export function parseCodexAuth(body: string): CodexAuthResult {
  if (Buffer.byteLength(body, "utf8") > MAX_CODEX_AUTH_BYTES) {
    return {
      ok: false,
      reason: "That file is too large to be a Codex sign-in.",
    };
  }
  let parsed: ReturnType<typeof codexAuthFile.safeParse>;
  try {
    parsed = codexAuthFile.safeParse(JSON.parse(body));
  } catch {
    return { ok: false, reason: "The Codex sign-in file is not valid JSON." };
  }
  if (!parsed.success) {
    return {
      ok: false,
      reason:
        "No ChatGPT sign-in in that file. Sign in to Codex with ChatGPT, not an API key.",
    };
  }
  return {
    ok: true,
    json: JSON.stringify(parsed.data),
    account: emailFromIdToken(parsed.data.tokens.id_token),
  };
}
