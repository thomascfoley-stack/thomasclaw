import { createHash, randomBytes } from "node:crypto";

// A pairing code is shown once in Settings, lives ten minutes and is spent by
// the first sign-in it delivers. Only its sha256 is stored.
export const PAIR_PREFIX = "hsc_";
export const PAIR_TTL_MS = 10 * 60_000;

export function mintPairingCode(): { code: string; hash: string } {
  const code = PAIR_PREFIX + randomBytes(24).toString("base64url");
  return { code, hash: hashPairingCode(code) };
}

export function hashPairingCode(code: string): string {
  return createHash("sha256").update(code).digest("hex");
}

export function bearerPairingCode(header: string | null): string | null {
  const match = /^Bearer\s+(\S+)$/i.exec(header ?? "");
  const code = match?.[1];
  return code?.startsWith(PAIR_PREFIX) ? code : null;
}

// The line the user runs. Codex signs in into a throwaway home (so this is a
// session of its own, not a copy of the one their CLI keeps refreshing), the
// file goes to HydraSpace, and the throwaway home is removed either way.
export function codexConnectCommand(origin: string, code: string): string {
  return (
    [
      `H=$(mktemp -d)`,
      `CODEX_HOME=$H codex login -c cli_auth_credentials_store=file`,
      `curl -sS -X POST ${origin}/api/harness/codex/connect -H "Authorization: Bearer ${code}" --data-binary @$H/auth.json`,
    ].join(" && ") + `; rm -rf $H`
  );
}
